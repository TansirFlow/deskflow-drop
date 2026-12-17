use crate::alerts::AlertEngine;
use crate::config::{normalize_alert_settings, AlertSettings, Host, TempTheme, ThresholdRule};
use crate::history::MetricHistory;
use crate::ssh::HostView;
use crate::ssh_metrics::{
    build_detail_monitor_script, build_monitor_script, parse_gpu, parse_jump_spec,
    parse_memory_details, parse_metrics_block, parse_physical_disk, parse_stat,
    validate_forward_input, validate_host_input, DiskInfo, GpuInfo, MemoryInfo, Metrics,
};
use crate::utils::safe_filename;
use serde_json::json;

fn sample_host() -> Host {
    Host {
        id: "h1".to_string(),
        name: "Box".to_string(),
        host: "10.0.0.5".to_string(),
        port: 22,
        username: "root".to_string(),
        jump: String::new(),
        auth_type: "agent".to_string(),
        key_path: String::new(),
        gpu_user_pattern: String::new(),
        auto_connect: true,
        created_at: 0,
    }
}

#[test]
fn safe_filename_sanitizes_and_truncates() {
    assert_eq!(safe_filename("a/b:c*d?.txt"), "a_b_c_d_.txt");
    assert_eq!(safe_filename("CON"), "_CON");
    assert_eq!(safe_filename("  ..  "), "download");
    let long = format!("{}.txt", "测试".repeat(60));
    let result = safe_filename(&long);
    assert!(result.len() <= 180);
    assert!(result.ends_with(".txt"));
}

#[test]
fn parse_stat_and_metrics_block_with_power() {
    let stat = parse_stat("cpu  100 0 50 850 0 0 0 0 0 0").unwrap();
    assert_eq!(stat.total, 1000.0);
    assert_eq!(stat.idle, 850.0);

    let block: Vec<String> = [
        "DFD_BEGIN 1700000000",
        "DFD_SYS Linux|box|2",
        "DFD_CPU cpu 100 0 0 900 0 0 0 0",
        "DFD_CPUS cpu0 100 0 0 900 0 0 0 0",
        "DFD_CPUS cpu1 10 0 0 90 0 0 0 0",
        "DFD_CPUTOP 0|0|0",
        "DFD_CPUTOP 1|0|1",
        "DFD_MEM MemTotal: 1000 kB",
        "DFD_MEM MemAvailable: 250 kB",
        "DFD_LOAD 1.00 0.50 0.25 1/100 1",
        "DFD_UPTIME 100.0",
        "DFD_TEMP x86_pkg_temp|61000",
        "DFD_TEMP acpitz|42000",
        "DFD_GPU 0, GPU-a, 60, 1000, 24000, 55, 150.5, 350, NVIDIA GeForce RTX 3090",
        "DFD_PROC 4242\tGPU-a\t1000\tpython train.py\troot\t/home/alice/robot\tpython train.py --gpu 0",
        "DFD_PROCSM 4242\t0\t78.5",
        "DFD_PROCSM 4242\t1\t-",
        "DFD_PS 6001 root 85.5 12.5 python train.py --gpu 0",
        "DFD_DISK /dev/sda1\text4\t1000000\t450000\t550000\t45%\t/",
        "DFD_DISK tmpfs\ttmpfs\t1000\t10\t990\t1%\t/run",
        "DFD_END",
    ]
    .iter()
    .map(|line| line.to_string())
    .collect();
    let (metrics, cpu) = parse_metrics_block(&block, None).expect("metrics");
    assert_eq!(metrics.cores, Some(2));
    assert_eq!(metrics.cpu_percent, None);
    assert_eq!(metrics.cpu_temperature_c, Some(61.0));
    assert_eq!(metrics.memory.as_ref().unwrap().percent, 75.0);
    assert_eq!(metrics.disks.len(), 1);
    assert_eq!(metrics.gpus[0].name, "NVIDIA GeForce RTX 3090");
    assert_eq!(metrics.gpus[0].power_draw_w, Some(150.5));
    assert_eq!(metrics.gpus[0].power_limit_w, Some(350.0));
    assert_eq!(metrics.processes[0].gpu_index, Some(0));
    assert_eq!(metrics.processes[0].sm_utilization, Some(78.5));
    assert_eq!(metrics.top_processes[0].pid, 6001);
    let previous = cpu.expect("cpu sample");

    let second: Vec<String> = [
        "DFD_BEGIN 1700000003",
        "DFD_CPU cpu 200 0 0 1800 0 0 0 0",
        "DFD_CPUS cpu0 200 0 0 1800 0 0 0 0",
        "DFD_CPUS cpu1 20 0 0 180 0 0 0 0",
        "DFD_CPUTOP 0|0|0",
        "DFD_CPUTOP 1|0|1",
        "DFD_END",
    ]
    .iter()
    .map(|line| line.to_string())
    .collect();
    let (next, _) = parse_metrics_block(&second, Some(&previous)).expect("second metrics");
    assert!((next.cpu_percent.unwrap() - 10.0).abs() < 1e-9);
    assert_eq!(next.cpus.len(), 2);
    assert!((next.cpus[1].percent.unwrap() - 10.0).abs() < 1e-9);
    assert_eq!(next.cpus[1].package, Some(0));
}

#[test]
fn parse_gpu_and_memory_details() {
    let gpu = parse_gpu("0, GPU-x, 60, 1024, 81920, 55, 150.5, 350, NVIDIA A100-SXM4-80GB").unwrap();
    assert_eq!(gpu.power_draw_w, Some(150.5));
    assert_eq!(gpu.power_limit_w, Some(350.0));
    assert_eq!(gpu.name, "NVIDIA A100-SXM4-80GB");
    let legacy = parse_gpu("0, GPU-xyz, [N/A], 1024, 81920, [Not Supported], NVIDIA A100-SXM4-80GB").unwrap();
    assert_eq!(legacy.power_draw_w, None);
    assert_eq!(legacy.power_limit_w, None);
    assert_eq!(legacy.name, "NVIDIA A100-SXM4-80GB");

    let dmi: Vec<String> = [
        "DFD_MEMINFO",
        "DFD_DMI Memory Device",
        "DFD_DMI \tTotal Width: 72 bits",
        "DFD_DMI \tData Width: 64 bits",
        "DFD_DMI \tSize: 32 GB",
        "DFD_DMI \tLocator: CPU0_DIMM_A1",
        "DFD_DMI \tType: DDR4",
        "DFD_DMI \tConfigured Memory Speed: 2933 MT/s",
        "DFD_DMI \tManufacturer: Samsung",
        "DFD_DMI \tPart Number: M393A4K40DB3-CWE",
        "DFD_DMI ",
        "DFD_DMI Memory Device",
        "DFD_DMI \tSize: No Module Installed",
        "DFD_DMI \tLocator: CPU0_DIMM_A2",
        "DFD_DMIEND",
        "DFD_EDACMC mc0\t3\t1",
        "DFD_MEMEND",
    ]
    .iter()
    .map(|line| line.to_string())
    .collect();
    let details = parse_memory_details(&dmi);
    assert_eq!(details.source, "dmi");
    assert_eq!(details.dimms.len(), 1);
    assert_eq!(details.dimms[0].manufacturer, "Samsung");
    assert_eq!(details.dimms[0].ecc, Some(true));
    assert_eq!(details.controllers[0].correctable, Some(3));

    let edac: Vec<String> = [
        "DFD_DMIEND",
        "DFD_EDACMC mc0\t0\t0",
        "DFD_EDAC mc0\tCPU_SrcID#0_MC#0_Chan#0_DIMM#0\t32768\t\t",
        "DFD_MEMEND",
    ]
    .iter()
    .map(|line| line.to_string())
    .collect();
    let fallback = parse_memory_details(&edac);
    assert_eq!(fallback.source, "edac");
    assert_eq!(fallback.dimms[0].size_bytes, 32 * 1024 * 1024 * 1024);
    assert_eq!(fallback.dimms[0].correctable, None);
}

#[test]
fn validates_hosts_forwards_and_scripts() {
    let valid = validate_host_input(&Host {
        name: String::new(),
        host: "example.com".to_string(),
        port: 2222,
        auto_connect: true,
        ..sample_host()
    })
    .unwrap();
    assert_eq!(valid.name, "root@example.com");
    assert_eq!(valid.port, 2222);
    assert!(validate_host_input(&Host { host: "-bad".to_string(), ..sample_host() }).is_err());
    assert!(validate_host_input(&Host { host: "bad host".to_string(), ..sample_host() }).is_err());

    let forward = validate_forward_input(
        &crate::config::Forward {
            id: String::new(),
            host_id: String::new(),
            name: String::new(),
            direction: "remote".to_string(),
            bind_host: "::1".to_string(),
            bind_port: 6006,
            target_host: "127.0.0.1".to_string(),
            target_port: 6007,
            auto_start: false,
            created_at: 0,
        },
        "h1",
    )
    .unwrap();
    assert_eq!(forward.name, "远程转发 6006 → 6007");
    assert_eq!(forward.bind_host, "::1");

    let jump_host = validate_host_input(&Host {
        host: "target.local".to_string(),
        jump: "me@jump.local:2200".to_string(),
        ..sample_host()
    })
    .unwrap();
    let jump = parse_jump_spec(&jump_host.jump).unwrap();
    assert_eq!(jump.username, "me");
    assert_eq!(jump.host, "jump.local");
    assert_eq!(jump.port, 2200);
    let script = build_monitor_script(5);
    assert!(script.contains("DFD_BEGIN"));
    assert!(script.contains("sleep 5"));
}

#[cfg(unix)]
#[test]
fn monitor_script_has_valid_shell_syntax() {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let script = build_monitor_script(1);
    let mut child = Command::new("sh")
        .arg("-n")
        .stdin(Stdio::piped())
        .spawn()
        .expect("spawn sh -n");
    child.stdin.as_mut().unwrap().write_all(script.as_bytes()).unwrap();
    assert!(child.wait().unwrap().success());
}

#[test]
fn alerts_trigger_after_duration_once_per_episode() {
    let mut settings = AlertSettings::default();
    settings.enabled = true;
    settings.rules.cpu = ThresholdRule { enabled: true, threshold: 90, duration_minutes: 1 };
    settings.rules.memory.enabled = false;
    settings.rules.disk.enabled = false;
    settings.rules.temperature.enabled = false;
    settings.rules.offline.enabled = false;
    let settings = normalize_alert_settings(&settings);
    let mut engine = AlertEngine::new();
    let mut metrics = Metrics::default();
    metrics.supported = true;
    metrics.cpu_percent = Some(95.0);
    let mut view = HostView {
        host: sample_host(),
        status: "online".to_string(),
        error: String::new(),
        error_info: None,
        metrics: Some(metrics),
        connected_at: Some(1),
    };
    assert!(engine.evaluate(&[view.clone()], &settings, 0).is_empty());
    assert!(engine.evaluate(&[view.clone()], &settings, 30_000).is_empty());
    let events = engine.evaluate(&[view.clone()], &settings, 60_000);
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].rule.as_deref(), Some("cpu"));
    assert_eq!(events[0].threshold, Some(90));
    assert!(engine.evaluate(&[view.clone()], &settings, 120_000).is_empty());
    view.metrics.as_mut().unwrap().cpu_percent = Some(10.0);
    engine.evaluate(&[view.clone()], &settings, 120_000);
    view.metrics.as_mut().unwrap().cpu_percent = Some(95.0);
    engine.evaluate(&[view.clone()], &settings, 120_000);
    assert_eq!(engine.evaluate(&[view], &settings, 180_000).len(), 1);
}

#[test]
fn history_averages_samples_per_minute() {
    let mut history = MetricHistory::new(std::path::PathBuf::from(""));
    let base = 1_700_000_040_000u64;
    let mut first = Metrics::default();
    first.timestamp = 1;
    first.cpu_percent = Some(10.0);
    first.memory = Some(MemoryInfo { total_bytes: 100, available_bytes: 50, used_bytes: 50, percent: 50.0 });
    first.disks = vec![DiskInfo {
        filesystem: "/dev/a".to_string(),
        fs_type: "ext4".to_string(),
        mount: "/".to_string(),
        total_bytes: 100,
        used_bytes: 70,
        available_bytes: 30,
        percent: 70.0,
    }];
    first.cpu_temperature_c = Some(40.0);
    first.gpus = vec![GpuInfo {
        index: 0,
        uuid: String::new(),
        name: "GPU".to_string(),
        utilization: Some(20.0),
        memory_used_bytes: 0,
        memory_total_bytes: 0,
        temperature: None,
        power_draw_w: None,
        power_limit_w: None,
    }];
    let mut second = first.clone();
    second.timestamp = 2;
    second.cpu_percent = Some(30.0);
    second.memory.as_mut().unwrap().percent = 60.0;
    history.record("h1", "Box", &first, base);
    history.record("h1", "Box", &second, base + 10_000);
    let series = history.series("h1", 0);
    assert_eq!(series.len(), 1);
    assert_eq!(series[0]["cpu"], json!(20.0));
    assert_eq!(series[0]["mem"], json!(55.0));
    assert_eq!(series[0]["disk"], json!(70.0));
    assert_eq!(series[0]["temp"], json!(40.0));
    assert_eq!(series[0]["gpu"], json!(20.0));
    history.record("h1", "Box", &second, base + 20_000);
    assert_eq!(history.series("h1", 0)[0]["cpu"], json!(20.0));
    history.remove_host("h1");
    assert!(history.series("h1", 0).is_empty());
}

#[test]
fn temp_theme_normalizes_invalid_values() {
    let theme = TempTheme {
        warn_at: 90,
        danger_at: 80,
        normal: "#ABCDEF".to_string(),
        warn: "red".to_string(),
        danger: "#123456".to_string(),
    };
    let normalized = crate::config::normalize_temp_theme(&theme);
    assert_eq!(normalized.warn_at, 75);
    assert_eq!(normalized.danger_at, 80);
    assert_eq!(normalized.warn, "#f2994a");
    assert_eq!(normalized.normal, "#abcdef");
}


#[test]
fn parses_cpu_model_and_physical_disks() {
    assert!(build_monitor_script(5).contains("DFD_CPUMODEL"));
    assert!(build_monitor_script(5).contains("lsblk -b -d -n -P"));
    let monitor = build_monitor_script(5);
    assert!(monitor.contains("pmon -i \"$gpu_index\" -c 1 -s um"));
    assert!(monitor.contains("DFD_PROCSM"));
    assert!(build_detail_monitor_script(5).contains("DFD_CPUMODEL"));
    let block: Vec<String> = [
        "DFD_BEGIN 1700000000",
        "DFD_SYS Linux|rtx3090x2|104",
        "DFD_CPUMODEL Intel(R) Xeon(R) Gold 6230R CPU @ 2.10GHz",
        "DFD_CPU cpu 100 0 0 900 0 0 0 0",
        "DFD_PHYS NAME=\"loop0\" MODEL=\"\" SIZE=\"66883584\" SERIAL=\"\" TYPE=\"loop\" ROTA=\"0\" TRAN=\"\"",
        "DFD_PHYS NAME=\"sda\" MODEL=\"INTEL SSDSC2KB48\" SIZE=\"480103981056\" SERIAL=\"\" TYPE=\"disk\" ROTA=\"0\" TRAN=\"sata\"",
        "DFD_PHYS NAME=\"sdb\" MODEL=\"ST4000NM0035\" SIZE=\"4000787030016\" SERIAL=\"ZA123456\" TYPE=\"disk\" ROTA=\"1\" TRAN=\"sata\"",
        "DFD_PHYS NAME=\"nvme0n1\" MODEL=\"Samsung SSD 990 PRO 2TB\" SIZE=\"2000398934016\" SERIAL=\"S7\" TYPE=\"disk\" ROTA=\"0\" TRAN=\"nvme\"",
        "DFD_END",
    ]
    .iter()
    .map(|line| line.to_string())
    .collect();
    let (metrics, _) = parse_metrics_block(&block, None).expect("metrics");
    assert_eq!(metrics.cpu_model.as_deref(), Some("Intel(R) Xeon(R) Gold 6230R CPU @ 2.10GHz"));
    assert_eq!(metrics.physical_disks.len(), 3);
    assert_eq!(metrics.physical_disks[0].name, "nvme0n1");
    assert_eq!(metrics.physical_disks[0].model, "Samsung SSD 990 PRO 2TB");
    assert_eq!(metrics.physical_disks[0].rotational, Some(false));
    assert_eq!(metrics.physical_disks[0].transport, "nvme");
    assert_eq!(metrics.physical_disks[1].name, "sda");
    assert_eq!(metrics.physical_disks[1].size_bytes, 480103981056);
    assert_eq!(metrics.physical_disks[2].serial, "ZA123456");
    assert_eq!(metrics.physical_disks[2].rotational, Some(true));
    let missing_model = parse_physical_disk("NAME=\"sdc\" MODEL=\"\" SIZE=\"100\" SERIAL=\"\" TYPE=\"disk\" ROTA=\"1\" TRAN=\"usb\"").unwrap();
    assert_eq!(missing_model.model, "未知型号");
    assert!(parse_physical_disk("NAME=\"loop0\" MODEL=\"\" SIZE=\"1\" TYPE=\"loop\" ROTA=\"0\" TRAN=\"\"").is_none());
}
