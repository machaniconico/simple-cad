# Privacy Policy

SimpleCAD is a static browser app. It is designed to keep drawings and imported files on the user's device unless the user explicitly exports or shares them.

## Data Stored Locally

SimpleCAD may store the following data in the browser:

- Drawing JSON autosave data.
- View position, zoom, grid, style, and other app settings.
- Service Worker cache entries for static app assets such as HTML, icons, the web manifest, and `sw.js`.

Autosave data is stored with browser `localStorage`. Service Worker caches are limited to known app shell assets and are not used for drawings, imported files, or exported documents.

## Data Not Sent by the App

SimpleCAD does not include analytics, advertising trackers, telemetry beacons, sign-in, cloud sync, or server-side drawing storage. Imported JSON, SVG, DXF, and image files are parsed in the browser. Exported JSON, SVG, PNG, DXF, and PDF files are generated in the browser and downloaded by the user.

The browser still requests static app files from the hosting origin, and the hosting provider may maintain standard access logs outside the app. SimpleCAD's Content Security Policy restricts active connections to the same origin and blocks third-party script, object, base, and form targets.

## User Control

Users can remove stored data by clearing the site data for the SimpleCAD origin in the browser. Exported files are ordinary local files under the user's control.

## Security

Report security-sensitive issues through the process in `SECURITY.md`, especially issues involving malicious imports, persistence/XSS, unsafe downloads, Service Worker cache behavior, or unintended data disclosure.
