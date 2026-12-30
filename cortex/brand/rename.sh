#!/bin/sh
# 建映像檔時把畫面上的站名換成 Cortex。原始碼裡不改，升級上游時這幾十處就不會衝突。
# 只換後面不是識別字元的 Karakeep：KarakeepLogo 這類元件名、@karakeep/ 套件名都不動。
set -eu
grep -rlE 'Karakeep' apps/web/app apps/web/components apps/web/lib/i18n/locales \
  | xargs sed -i -E 's/Karakeep([^A-Za-z0-9_]|$)/Cortex\1/g'
