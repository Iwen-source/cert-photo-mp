#!/bin/sh
# 使用微信开发者工具 CLI 部署 certCore 云函数。
# 需预先设置环境变量：installPath（开发者工具安装路径）、envId（云开发环境 ID）、projectPath（项目路径）。
set -eu
: "${installPath:?请设置 installPath}"
: "${envId:?请设置 envId}"
: "${projectPath:?请设置 projectPath}"
"${installPath}" cloud functions deploy --e "${envId}" --n certCore --r --project "${projectPath}"
