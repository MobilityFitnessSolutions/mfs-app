# MFS Session Manager

Client, package and session tracker for Mobility Fitness Solutions.

- Live app: https://mobilityfitnesssolutions.github.io/mfs-app/
- Sign-in: Google (Firebase Auth). The admin is the owner's Google account; trainers get in once their Gmail is saved on their trainer profile (Team page).
- Data: Cloud Firestore (project `mfs-app-7ddd2`). Security rules live in `firestore.rules` and are pasted into Firebase console → Firestore → Rules.
- Works offline and installs to a phone's home screen (Share → Add to Home Screen on iPhone; menu → Install app on Android).

Files: `index.html` (the whole app), `manifest.webmanifest` + `icon.svg` (install), `sw.js` (offline), `firestore.rules`.
