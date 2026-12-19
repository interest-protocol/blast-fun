# Waits until the second $1 begins, to a few hundredths, so that sessions start together; returns at once when it has passed.
left=$(($1 - $(date +%s) - 1)); [ $left -gt 0 ] && sleep $left
while [ "$(date +%s)" -lt "$1" ]; do sleep 0.02; done
