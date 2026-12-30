# Health Day

Export daily steps and average body weight from Apple Health to a CSV file or an HTTPS endpoint you control. The SwiftUI app works without an account or server. A small Node.js 24 receiver stores summaries in SQLite with no npm dependencies.

**Early preview** · Opt-in background sync and manual export. Physical-device accuracy and real server delivery still need verification. Independent project, unaffiliated with Apple or HealthDay news.

## Try the iPhone app

1. Open `HealthDay.xcodeproj` in Xcode 16 or later. Choose the HealthDay scheme and an iPhone running iOS 17 or later. For a physical phone, select your signing team, a unique bundle identifier and a provisioning profile supporting HealthKit.
2. Select a reporting time zone and a range of 1, 7, 14 or 30 days. Tap **Read Apple Health**. Choose which measurements to share.
3. Review the summary. Use **Save CSV** to export locally. CSV files contain sensitive information in plain text. **Clear** discards the preview. It leaves configured automatic uploads running.

Synthetic CSV showing zero steps, missing weight and missing steps respectively:

```csv
date,steps,weight_lb
2026-03-08,0,
2026-03-07,,145.5
```

The app uses [HealthKit statistics](https://developer.apple.com/documentation/healthkit/hkstatisticsquerydescriptor) for cumulative steps and arithmetic mean body mass in pounds rounded to one decimal. Each Gregorian calendar day runs from local midnight to the next midnight in the selected zone. Samples are assigned by start time, including samples spanning midnight. Today is incomplete. Source overlap and boundary handling can differ from the Health app. Compare totals on your own devices before relying on them.

[HealthKit read privacy](https://developer.apple.com/documentation/healthkit/authorizing-access-to-health-data) means an empty result can also mean restricted access. Unavailable fields stay blank in CSV and absent in JSON. Days without readings are omitted. A query failure cancels the preview.

## Run your own receiver

Read [the security checklist](SECURITY.md) first. Use a dedicated private data directory outside your checkout. Generate a new token with `openssl rand -hex 32` in a private terminal and save it in your password manager. In Bash, from the repository root:

```bash
server="$PWD/receiver/server.mjs"
mkdir -m 700 "$HOME/health-day-data" && cd "$HOME/health-day-data" || exit 1
read -rs -p 'Upload token: ' TOKEN
export TOKEN
DAY_ZONE=America/New_York node "$server"
```

On subsequent runs, enter the existing directory instead of creating it. Unset TOKEN after stopping the server. Match DAY_ZONE to the exact identifier in the app. The process listens on 127.0.0.1 port 8787 and creates health.sqlite. Put a TLS reverse proxy in front of it before connecting your phone. The app accepts an HTTPS origin such as `https://example.org` and adds the route below. Enable **Send to my server**, enter the origin and token, then confirm the destination. Redirects are refused.

## Automatic uploads

After previewing readings, select **Send to my server**, enter your HTTPS origin and upload token, then choose **Set up automatic sync**. Confirm the origin and reporting zone. Automatic sync always refreshes the last 14 calendar days including today, independent of the preview range. Use **Stop and forget server** before changing the destination or reporting zone.

The app registers [HealthKit observers](https://developer.apple.com/documentation/healthkit/executing-observer-queries) at launch when enabled and requests hourly delivery. iOS chooses when to wake the app. This is not a timer. Sync also runs on activation and retries on observed unlock or network recovery while running. A locked device may defer access. Open the app and use **Sync now** to recover after force-quit or suspension. A successful timestamp means the server returned 204. It does not guarantee all permissions or complete data.

## Optional read-only access

To let a separate integration fetch summaries, set READ_TOKEN in the receiver environment to a **different** random 64-character lowercase hex value. Restart the receiver. Keep the read token off the phone. Without it, GET is disabled. With it, an authenticated `GET /v1/days` using the read bearer token returns the latest 14 stored dates, newest first, in the same JSON shape as POST. Dates may be older than two weeks if there are gaps. No query parameters are supported. Only the write token can POST. Rotate either secret independently and restart to revoke it.

## Implement your own endpoint

`POST /v1/days` with `Content-Type: application/json` and `Authorization: Bearer <64 lowercase hex characters>`. Example synthetic request body:

```json
{"zone":"America/New_York","days":[{"date":"2026-03-08","steps":0},{"date":"2026-03-07","weight_lb":145.5}]}
```

Accept 1–31 distinct valid dates and at most 16 KiB. Each needs a nonnegative safe integer step count, a positive finite weight, or both. Reject nulls and unknown fields. Return 204 only after committing the whole batch. The reference receiver rejects bad credentials (401), malformed JSON (400), oversized bodies (413), other content types (415) and invalid data or zones (422).

Rows are keyed by zone and date. Repeat uploads overwrite supplied fields and preserve omitted fields. A retry of the same snapshot is safe in isolation. The app sends X-Captured-At in Unix milliseconds from the start of the read. After the first timestamped write, the receiver rejects older or undated snapshots for that zone with 409. Times over five minutes ahead return 422. Keep clocks synchronized and use one uploading device per database. Refresh before retrying. Removing a measurement in Health will not erase a server copy.

## Verify changes

Run from the repository root on macOS with Xcode and Node 24:

```sh
swiftc App/Day.swift Tests/main.swift -o /tmp/health-day-check && /tmp/health-day-check
swiftc App/Day.swift App/Upload.swift Tests/Transfer.swift -o /tmp/health-day-transfer
SWIFT_TRANSFER=/tmp/health-day-transfer SWIFT_CHECK=/tmp/health-day-check node --test receiver/server.test.mjs
xcodebuild -scheme HealthDay -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

Before real use, test on a signed phone with one permission denied, a known weight in kilograms, overlapping watch and phone activity, a midnight boundary and an offline retry. Verify a redirect never receives a second request and compare the stored row with the preview.

[MIT license](LICENSE)
