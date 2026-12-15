use crate::ssh::HostView;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::PathBuf;

const MINUTE_MS: u64 = 60_000;
pub const DEFAULT_RETENTION_MS: u64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Serialize, Deserialize, Clone, Default)]
struct Bucket {
    t: u64,
    #[serde(default)]
    cpu: Option<f64>,
    #[serde(default)]
    mem: Option<f64>,
    #[serde(default)]
    disk: Option<f64>,
    #[serde(default)]
    temp: Option<f64>,
    #[serde(default)]
    gpu: Option<f64>,
    #[serde(default)]
    counts: HashMap<String, u32>,
}

impl Bucket {
    fn add(&mut self, key: &str, value: Option<f64>) {
        let Some(value) = value.filter(|value| value.is_finite()) else {
            return;
        };
        let count = self.counts.entry(key.to_string()).or_insert(0);
        *count += 1;
        let slot = match key {
            "cpu" => &mut self.cpu,
            "mem" => &mut self.mem,
            "disk" => &mut self.disk,
            "temp" => &mut self.temp,
            "gpu" => &mut self.gpu,
            _ => return,
        };
        *slot = Some(match *slot {
            Some(current) => current + (value - current) / *count as f64,
            None => value,
        });
    }

    fn value<'a>(&'a self, key: &str) -> Option<f64> {
        match key {
            "cpu" => self.cpu,
            "mem" => self.mem,
            "disk" => self.disk,
            "temp" => self.temp,
            "gpu" => self.gpu,
            _ => None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct HostHistory {
    #[serde(default)]
    name: String,
    #[serde(default)]
    buckets: BTreeMap<u64, Bucket>,
}

#[derive(Serialize, Deserialize, Default)]
struct HistoryFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    saved_at: u64,
    #[serde(default)]
    hosts: HashMap<String, HostHistory>,
}

pub struct MetricHistory {
    file_path: PathBuf,
    retention_ms: u64,
    hosts: HashMap<String, HostHistory>,
    last_sample: HashMap<String, u64>,
    dirty: bool,
}

impl MetricHistory {
    pub fn new(file_path: PathBuf) -> Self {
        let mut history = Self {
            file_path,
            retention_ms: DEFAULT_RETENTION_MS,
            hosts: HashMap::new(),
            last_sample: HashMap::new(),
            dirty: false,
        };
        history.load();
        history
    }

    fn load(&mut self) {
        let Ok(text) = fs::read_to_string(&self.file_path) else {
            return;
        };
        let Ok(file) = serde_json::from_str::<HistoryFile>(&text) else {
            return;
        };
        let cutoff = now_millis().saturating_sub(self.retention_ms);
        for (host_id, entry) in file.hosts {
            let buckets: BTreeMap<u64, Bucket> = entry
                .buckets
                .into_iter()
                .filter(|(timestamp, _)| *timestamp >= cutoff)
                .collect();
            if !buckets.is_empty() {
                self.hosts.insert(host_id, HostHistory { name: entry.name, buckets });
            }
        }
    }

    pub fn record_hosts(&mut self, hosts: &[HostView]) {
        let now = now_millis();
        for host in hosts {
            if let Some(metrics) = &host.metrics {
                self.record(&host.host.id, &host.host.name, metrics, now);
            }
        }
    }

    pub fn record(&mut self, host_id: &str, name: &str, metrics: &crate::ssh_metrics::Metrics, now: u64) {
        if host_id.is_empty() {
            return;
        }
        if metrics.timestamp > 0 && self.last_sample.get(host_id) == Some(&metrics.timestamp) {
            return;
        }
        if metrics.timestamp > 0 {
            self.last_sample.insert(host_id.to_string(), metrics.timestamp);
        }
        let entry = self.hosts.entry(host_id.to_string()).or_default();
        if !name.is_empty() {
            entry.name = name.to_string();
        }
        let t = now / MINUTE_MS * MINUTE_MS;
        let bucket = entry.buckets.entry(t).or_insert_with(|| Bucket { t, ..Default::default() });
        bucket.add("cpu", metrics.cpu_percent);
        bucket.add("mem", metrics.memory.as_ref().map(|memory| memory.percent));
        let disk = metrics
            .disks
            .iter()
            .map(|disk| disk.percent)
            .fold(None::<f64>, |best, value| Some(best.map_or(value, |current| current.max(value))));
        bucket.add("disk", disk);
        bucket.add("temp", metrics.cpu_temperature_c);
        let gpu = if metrics.gpus.is_empty() {
            None
        } else {
            Some(
                metrics
                    .gpus
                    .iter()
                    .map(|gpu| gpu.utilization.unwrap_or(0.0))
                    .fold(0.0_f64, f64::max),
            )
        };
        bucket.add("gpu", gpu);
        self.prune(now);
        self.dirty = true;
    }

    fn prune(&mut self, now: u64) {
        let cutoff = now.saturating_sub(self.retention_ms);
        let mut empty_hosts = Vec::new();
        for (host_id, entry) in self.hosts.iter_mut() {
            entry.buckets.retain(|timestamp, _| *timestamp >= cutoff);
            if entry.buckets.is_empty() {
                empty_hosts.push(host_id.clone());
            }
        }
        for host_id in empty_hosts {
            self.hosts.remove(&host_id);
        }
    }

    pub fn prune_hosts(&mut self, host_ids: &[String]) {
        let keep: std::collections::HashSet<&String> = host_ids.iter().collect();
        self.hosts.retain(|host_id, _| keep.contains(host_id));
        self.last_sample.retain(|host_id, _| keep.contains(host_id));
    }

    pub fn remove_host(&mut self, host_id: &str) {
        self.hosts.remove(host_id);
        self.last_sample.remove(host_id);
        self.dirty = true;
    }

    pub fn series(&self, host_id: &str, since: u64) -> Vec<Value> {
        let Some(entry) = self.hosts.get(host_id) else {
            return Vec::new();
        };
        entry
            .buckets
            .values()
            .filter(|bucket| bucket.t >= since)
            .map(|bucket| {
                json!({
                    "t": bucket.t,
                    "cpu": round1(bucket.value("cpu")),
                    "mem": round1(bucket.value("mem")),
                    "disk": round1(bucket.value("disk")),
                    "temp": round1(bucket.value("temp")),
                    "gpu": round1(bucket.value("gpu"))
                })
            })
            .collect()
    }

    pub fn flush(&mut self) {
        if !self.dirty {
            return;
        }
        let payload = HistoryFile {
            version: 1,
            saved_at: now_millis(),
            hosts: self.hosts.clone(),
        };
        let Ok(serialized) = serde_json::to_string(&payload) else {
            return;
        };
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let temporary = self.file_path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| -> std::io::Result<()> {
            fs::write(&temporary, serialized.as_bytes())?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&temporary, fs::Permissions::from_mode(0o600))?;
            }
            fs::rename(&temporary, &self.file_path).or_else(|_| {
                fs::write(&self.file_path, serialized.as_bytes())?;
                let _ = fs::remove_file(&temporary);
                Ok(())
            })
        })();
        if result.is_ok() {
            self.dirty = false;
        } else {
            let _ = fs::remove_file(&temporary);
        }
    }

}

fn round1(value: Option<f64>) -> Option<f64> {
    value.filter(|value| value.is_finite()).map(|value| (value * 10.0).round() / 10.0)
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}
