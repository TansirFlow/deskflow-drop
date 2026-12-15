'use strict';

const { build } = require('../package.json');

module.exports = {
  ...build,
  directories: {
    ...build.directories,
    output: 'release/arm64'
  },
  win: {
    ...build.win,
    target: [{ target: 'nsis', arch: ['arm64'] }]
  }
};
