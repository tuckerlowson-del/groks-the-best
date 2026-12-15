# WiFi Commander Receiver

Android companion receiver for the WiFi Commander laptop walkie-talkie feature.

## Build
GitHub Actions builds a debug APK automatically when this folder or its workflow changes. Open the repository's **Actions** tab, open **Build WiFi Commander Receiver APK**, then download the `WiFi-Commander-Receiver-APK` artifact.

## Current protocol
- WebSocket: `ws://<laptop-ip>:8765/audio`
- Audio payload: raw PCM, 16 kHz, mono, signed 16-bit little-endian.
- Phone and laptop must be on the same trusted local Wi-Fi network.
- Keep the receiver app open while receiving.

The laptop-side sender must implement this exact WebSocket endpoint and PCM format before live transmission works. This APK does not make WiFi Commander transmit by itself.
