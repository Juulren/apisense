#!/usr/bin/env bash
set -euo pipefail
device_id="$1"
mkdir -p .artifacts
collect_diagnostics() {
  task_status=$?
  if [ "$task_status" -ne 0 ]; then
    "$HOME/.maestro/bin/maestro" --device "$device_id" test --test-output-dir .artifacts/ios-diagnostics .maestro/ios-failure.yaml || true
  fi
  xcrun simctl spawn "$device_id" log show --last 10m --style compact --predicate 'process == "ApisenseDemo" OR process == "securityd"' > .artifacts/ios-runtime.log 2>&1 || true
  exit "$task_status"
}
trap collect_diagnostics EXIT
xcrun simctl uninstall "$device_id" com.apisense.demo || true
xcrun simctl install "$device_id" .artifacts/ios-app/ApisenseDemo.app
xcrun simctl launch "$device_id" com.apisense.demo
if [ "${EXPO_PUBLIC_SECURITY_QA:-0}" = "1" ]; then
  "$HOME/.maestro/bin/maestro" --device "$device_id" test --format junit --output .artifacts/ios-security.xml --test-output-dir .artifacts/ios-security-maestro .maestro/security.yaml
fi
demo_status=0
"$HOME/.maestro/bin/maestro" --device "$device_id" test --format junit --output .artifacts/ios-demo.xml --test-output-dir .artifacts/ios-maestro .maestro/demo.yaml || demo_status=$?
# Pictures of every screen, light and dark. They are for looking at: a missed one
# is reported, and does not turn a working build into a failed one.
pictures() {
  "$HOME/.maestro/bin/maestro" --device "$device_id" test --test-output-dir .artifacts/ios-maestro "$1" ||
    echo "::warning::Capturas incompletas: $1"
}
pictures .maestro/ios-screens.yaml
xcrun simctl ui "$device_id" appearance dark
pictures .maestro/ios-screens-dark.yaml
xcrun simctl ui "$device_id" appearance light
# The pictures are taken either way; the demo flow still decides the result.
exit "$demo_status"
