# Health Day 0.2.0 device checklist

Use an iPhone with a development profile for HealthKit and background delivery. Use a disposable receiver and test credentials on a trusted network. Verify the HTTPS origin before uploading. Record pass or fail, device and OS version, time zone and app build. Keep readings, secrets, screenshots and exports private.

## Dates and permissions

- [ ] Choose the reporting zone before reading. Switch off End today and select one completed date older than 30 days. Confirm the date in both preview and CSV. Switch to seven days and verify that the selected day is included. Missing days may be absent.
- [ ] Change the end date or range. Verify the old preview and upload form clear. Change the zone and verify End today resets. Check a date near midnight where the reporting zone differs from the phone.
- [ ] Check spring and autumn daylight saving dates in a zone with clock changes. Verify adjacent dates have no duplicated or missing midnight. Compare steps from an overlapping phone and wearable, including an interval across midnight. Investigate any discrepancy before relying on totals.
- [ ] Test one known weight recorded in kilograms and a day with multiple weigh-ins. Expect the arithmetic mean converted to pounds and rounded to one decimal.
- [ ] Allow steps only, then weight only. An unavailable field should be blank in CSV and absent from JSON. A real zero stays zero. With neither measurement available, there should be no report to upload.

## Manual transfer and storage

- [ ] Enter a test upload token and open the confirmation. Background the app, then reopen. Confirm the alert is dismissed and the token is empty. Re-enter it to send. Verify an already configured automatic destination remains unchanged.
- [ ] Send a historical report twice. Compare the preview to a local receiver export for the same zone. Verify one row per date. A partial correction should preserve the omitted field. Check that the read endpoint returns at most 14 stored dates.
- [ ] Verify a wrong or revoked upload token fails. Confirm that redirects never receive a second request. Check that the read credential cannot upload and the write credential cannot read.
- [ ] Rotate the file credentials and restart. Verify old credentials fail. Check that a missing file stops startup and that the configured database retains previous records.

## Automatic delivery and recovery

- [ ] Enable automatic sync from a historical preview. Confirm the configured zone and destination. Verify the upload covers available readings in the latest 14 calendar days through today, independent of the preview.
- [ ] Use Sync now while offline. Confirm the last success time stays unchanged. Reconnect, unlock and reopen if necessary. Check a fresh successful upload without duplicate rows.
- [ ] With the app in the background, observe a new Health reading. Verify a receiver update before bringing the app back to the foreground. Repeat with the phone locked and check recovery after unlock. Delivery timing is controlled by iOS. Mark unattended delivery unverified if only foreground recovery succeeds.
- [ ] Confirm Clear discards the preview but leaves sync on. Stop and forget server, relaunch and verify automatic sync stays off. Revoke disposable credentials and securely dispose of test exports and receiver data.
