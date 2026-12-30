# Security and privacy

Use synthetic examples in issues. Never attach a real export, token, database, Health screenshot or request log. Report vulnerabilities privately through GitHub security advisories if available, or use the maintainer's public profile contact.

The phone requests read access to steps and body mass only. Preview data and manual upload credentials live in memory. Automatic sync stores the destination, zone and write token in an unlocked-only, device-local Keychain item. Preferences store the selected preview zone, sync flag and last successful upload time. Clear discards the preview. Stop and forget server cancels work and removes saved credentials. An in-flight request may already have reached the server. The app does not control copies made by Files, backups, keyboards or the recipient. Keep exports away from shared and cloud-synced folders.

The optional receiver is single-user. Anyone holding its write token can overwrite entries. The optional read token exposes recent readings. Use one isolated database and separate random read and write secrets per person. Rotate a compromised token by replacing it and restarting the process. Review stored rows after suspected misuse. There is no deletion API or audit history.

Bind the process to loopback behind a trusted HTTPS reverse proxy. Reject cleartext, disable request body and authorization logging, enforce request size and rate limits, and restrict OS access to the private working directory. Protect storage and backups with encryption. SQLite is plaintext. Stop the receiver before moving or removing its database and sidecar files. Account for backups separately.
