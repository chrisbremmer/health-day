# Security and privacy

Use synthetic examples in issues. Never attach a real export, token, database, Health screenshot or request log. Report vulnerabilities privately through GitHub security advisories if available, or use the maintainer's public profile contact.

The phone requests read access to steps and body mass only. Preview data and credentials live in memory. Clear removes the current preview and destination from the UI. The app does not control copies made by Files, backups, keyboards or the recipient. Keep exports away from shared and cloud-synced folders.

The optional receiver is single-user. Anyone holding its token can overwrite entries. Use one isolated database and one independent random secret per person. Rotate a compromised token by replacing it and restarting the process. Review stored rows after suspected misuse. There is no deletion API or audit history.

Bind the process to loopback behind a trusted HTTPS reverse proxy. Reject cleartext, disable request body and authorization logging, enforce request size and rate limits, and restrict OS access to the private working directory. Protect storage and backups with encryption. SQLite is plaintext. Stop the receiver before moving or removing its database and sidecar files. Account for backups separately.
