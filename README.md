# Health Day

Export daily steps and average body weight from Apple Health to a CSV file or an HTTPS endpoint you control. The SwiftUI app works without an account or server. A small Node.js 24 receiver stores summaries in SQLite with no npm dependencies.

**0.2.0 preview** · Opt-in background sync and manual export. Physical-device accuracy and real server delivery still need verification. Independent project, unaffiliated with Apple or HealthDay news.

## Try the iPhone app

1. Open `HealthDay.xcodeproj` in Xcode 16 or later. Choose the HealthDay scheme and an iPhone running iOS 17 or later. For a physical phone, select your signing team, a unique bundle identifier and a provisioning profile supporting HealthKit.
2. Select the reporting time zone first. Leave **End today** on for recent days, or switch it off and pick an inclusive end date. Choose 1, 7, 14 or 30 days. For a single historical date, choose 1. Tap **Read Apple Health**. Choose which measurements to share.
3. Review the summary. Use **Save CSV** to export locally. CSV files contain sensitive information in plain text. **Clear** discards the preview. It leaves configured automatic uploads running. Changing the zone resets the end date to today.

Synthetic CSV showing zero steps, missing weight and missing steps respectively:

```csv
date,steps,weight_lb
2026-03-08,0,
2026-03-07,,145.5
```

The app uses [HealthKit statistics](https://developer.apple.com/documentation/healthkit/hkstatisticsquerydescriptor) for cumulative steps and arithmetic mean body mass in pounds rounded to one decimal. Each Gregorian calendar day runs from local midnight to the next midnight in the selected zone. Samples are assigned by start time, including samples spanning midnight. Today is incomplete. Source overlap and boundary handling can differ from the Health app. Compare totals on your own devices before relying on them.

[HealthKit read privacy](https://developer.apple.com/documentation/healthkit/authorizing-access-to-health-data) means an empty result can also mean restricted access. Unavailable fields stay blank in CSV and absent in JSON. Days without readings are omitted. A query failure cancels the preview.

## Run your own receiver

Read [the security checklist](SECURITY.md) first. Run these commands from the repository root with Node 24. Use an encrypted, private directory outside your checkout. On first setup, create a random write token once. Use a password manager to transfer it privately to the phone.

```sh
umask 077
mkdir -m 700 "$HOME/health-day-data" &&
  openssl rand -hex 32 > "$HOME/health-day-data/write.token"
```

On each start, match DAY_ZONE exactly to the identifier selected in the app.

```sh
export DAY_DB="$HOME/health-day-data/health.sqlite"
export DAY_ZONE=America/New_York
DAY_TOKEN_FILE="$HOME/health-day-data/write.token" node receiver/server.mjs
```

If upgrading, point DAY_DB at your existing database. It defaults to health.sqlite in the working directory. The receiver creates a missing database in an existing directory. No schema migration is required from the previous release.

| Purpose | Direct value | File path |
| --- | --- | --- |
| Upload credential (required) | TOKEN | DAY_TOKEN_FILE |
| Read credential (optional) | READ_TOKEN | DAY_READ_TOKEN_FILE |

Set only one source per credential. Each file contains one distinct 64-character lowercase hex token. A trailing newline is fine. Missing files, malformed tokens, conflicting sources and reused credentials prevent startup. Restrict file access to the service account. Restart after rotation.

The receiver listens on 127.0.0.1 port 8787. Put a trusted TLS reverse proxy in front of it before connecting the phone. Turn on **Send to my server**, enter an HTTPS origin such as `https://example.org` and your upload token, then confirm. Redirects are refused. Manual uploads send the preview, even when automatic sync is already configured. They require separate entry of the destination and token and leave saved settings unchanged.

## Export a server CSV

From the repository root, use the same DAY_DB and DAY_ZONE as the receiver. Choose a new private output file. The example uses shell noclobber to protect an existing export.

```sh
(umask 077; set -C; node receiver/export.mjs > "$HOME/health-day-data/summary.csv")
```

The local CLI opens SQLite read-only and writes the latest 365 eligible dates for that exact zone to standard output, oldest first. The header is `date,steps,weight_lb`. Missing values stay blank and zero remains zero. An empty result contains just the header. No token or network endpoint is needed. This limits the export to one zone because the CSV has no zone column. A historical backfill older than the 14 most recent stored dates can appear here without appearing in the read API.

## Automatic uploads

After previewing readings, select **Send to my server**, enter your HTTPS origin and upload token, then choose **Set up automatic sync**. Confirm the origin and reporting zone. Automatic sync always refreshes the last 14 calendar days including today, independent of the preview range. Use **Stop and forget server** before changing the destination or reporting zone.

The app registers [HealthKit observers](https://developer.apple.com/documentation/healthkit/executing-observer-queries) at launch when enabled and requests hourly delivery. iOS chooses when to wake the app. This is not a timer. Sync also runs on activation and retries on observed unlock or network recovery while running. A locked device may defer access. Open the app and use **Sync now** to recover after force-quit or suspension. A successful timestamp means the server returned 204. It does not guarantee all permissions or complete data.

## Optional read-only access

To let a separate integration fetch summaries, configure READ_TOKEN or DAY_READ_TOKEN_FILE with a **different** random 64-character lowercase hex value. Restart the receiver. Keep the read token off the phone. Without it, GET is disabled. With it, an authenticated `GET /v1/days` using the read bearer token returns the latest 14 stored dates, newest first, in the same JSON shape as POST. Dates may be older than two weeks if there are gaps. No query parameters are supported. Only the write token can POST. Rotate either secret independently and restart to revoke it.

## Implement your own endpoint

`POST /v1/days` with `Content-Type: application/json` and `Authorization: Bearer <64 lowercase hex characters>`. The receiver also accepts JSON media type parameters such as `application/json; charset=utf-8`. Example synthetic request body follows.

```json
{"zone":"America/New_York","days":[{"date":"2026-03-08","steps":0},{"date":"2026-03-07","weight_lb":145.5}]}
```

Accept 1–31 distinct valid dates and at most 16 KiB. Each needs a nonnegative safe integer step count, a positive finite weight, or both. Reject nulls and unknown fields. Return 204 only after committing the whole batch. The reference receiver rejects bad credentials (401), malformed JSON (400), oversized bodies (413), other content types (415) and invalid data or zones (422).

Rows are keyed by zone and date. Repeat uploads overwrite supplied fields and preserve omitted fields. Repeated values skip daily row updates. A newer capture still advances the stale-upload check. The app sends X-Captured-At in Unix milliseconds from the start of the read. After the first timestamped write, the receiver rejects older or undated snapshots for that zone with 409. Times over five minutes ahead return 422. Keep clocks synchronized and use one uploading device per database. Refresh before retrying. Removing a measurement in Health will not erase a server copy.

## Verify changes

Run from the repository root on macOS with Xcode and Node 24:

```sh
swiftc App/Day.swift Tests/main.swift -o /tmp/health-day-check && /tmp/health-day-check
swiftc App/Day.swift App/Upload.swift Tests/Transfer.swift -o /tmp/health-day-transfer
SWIFT_TRANSFER=/tmp/health-day-transfer SWIFT_CHECK=/tmp/health-day-check node --test receiver/server.test.mjs
xcodebuild -scheme HealthDay -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

Before real use, complete the [physical device checklist](DEVICE_TESTING.md) on a signed phone.

[MIT license](LICENSE)
