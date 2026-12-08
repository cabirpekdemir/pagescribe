#!/bin/bash
# Optional: copies photos uploaded by the phone app to cloud storage with rclone
# (Google Drive, Dropbox, S3, …). Only adds files; never deletes anything on the remote.
#
# Run from cron, e.g. every 3 minutes:
#   */3 * * * * PHOTO_DIR=/opt/pagescribe/data/photos RCLONE_REMOTE=gdrive REMOTE_FOLDER="PageScribe/Photos" /opt/pagescribe/scripts/drive-sync.sh
#
# Set up the remote first with `rclone config`. For Google Drive, create your own OAuth client
# in rclone config: the shared default client is heavily rate-limited.
set -u
PHOTO_DIR="${PHOTO_DIR:?set PHOTO_DIR to the photo folder of the server}"
RCLONE_REMOTE="${RCLONE_REMOTE:?set RCLONE_REMOTE to an rclone remote name}"
REMOTE_FOLDER="${REMOTE_FOLDER:-PageScribe/Photos}"
LOG="${LOG:-/var/log/pagescribe-sync.log}"
LOCK="${LOCK:-/tmp/pagescribe-sync.lock}"

exec 9>"$LOCK"; flock -n 9 || exit 0          # one copy at a time
[ -n "$(ls -A "$PHOTO_DIR" 2>/dev/null)" ] || exit 0
# Each volume is its own sub-folder (vol1, vol2, …) and is copied as such.
rclone copy "$PHOTO_DIR" "$RCLONE_REMOTE:$REMOTE_FOLDER" --include "vol*/P*.jpg" \
  --tpslimit 4 --retries 5 --low-level-retries 10 --log-file "$LOG" --log-level NOTICE
