# TeleVault

TeleVault is an installable web app that stores files in your own Telegram vault. The app can be hosted on GitHub Pages, including at a repository subpath.

## Update GitHub Pages

1. Extract the release ZIP. Upload the files at the top level of the ZIP to the folder GitHub Pages publishes, replacing matching filenames. Keep the JavaScript files, manifest, and icons next to `index.html`.
2. Wait for the Pages deployment to complete and open your existing HTTPS Pages URL. Reload it once so the new service worker can take control. Open the same URL to keep your existing browser session and vault data.
3. On Android, check Settings for haptics and device alerts. If your installed copy does not appear in Android's Share menu after updating, reinstall the PWA from the Pages URL. Review any pending or staged files before uninstalling.

## Library tools

- **Backup report.** New uploads are read back after the queue finishes. **Verified** means the restored bytes match the fingerprint of the original picked for upload. **Read back** means a full read succeeded, and no original fingerprint was available for comparison. Test restore reads the entire file. Keep originals for any incomplete, unverified, failed, or mismatched files. Read-back checks use your internet connection.
- **Transfers.** Standard downloads checkpoint to private browser storage on supported browsers. Resume, save again, or clear a local copy here. Staging can take up additional storage on the phone. **Download directly** in the file viewer streams to browser Downloads without staging. Direct downloads use the browser's normal retry behavior.
- **Albums and Favorites.** Albums can include photos, videos, and other files without copying them. The Timeline groups files by month. Album names, covers, favorites, history, fingerprints, and unfinished downloads are kept in this browser for the signed-in Telegram account.
- **Trash.** Moving a file to Trash records a marker in your Telegram vault. Restore reverses that marker. Permanent deletion is separate and requires confirmation. Older builds of TeleVault can still show files moved to Trash because they do not read the marker.
- **Storage cleanup.** Pick original files to compare their contents with copies already read back from the vault. Delete only the reviewed files you intend to remove using Android Gallery or Files. TeleVault does not delete your device originals.
- **Share inbox.** With a compatible installed Android PWA, share files to TeleVault from another app. Choose a vault folder in the inbox before uploading. Remove staged inbox copies when you no longer need them. Device storage limits apply.

## If older uploads are missing

Tap **Refresh** from the vault header and wait for Telegram to finish listing the vault. The app checks Saved Messages, existing vault channels, and bot chats that contain TeleVault records. **Settings → Find older uploads** can also look up the old Turbo bot by username. A bot token is only needed to reconnect Turbo uploads. Use the same Telegram account that received the files. Missing parts appear as incomplete when the app can find at least one part. Encrypted files still need the original vault password.

GitHub Pages hosts the app files. Telegram handles the vault files and transfers. Browser and device support determine whether haptics, notifications, Android Share, and resumable downloads are available. Screen-lock uploads are outside this release.
