# debloat-check

Before you remove a preinstalled Android app: do you use it, what does it open, and what is left to do its job?

Debloat lists tell you what is safe to remove on phones in general. They cannot know what you do with yours. The
list behind [Canta](https://github.com/samolego/Canta) and
[UAD-NG](https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation) marks Mi
Video as "Recommended" to remove. On my phone it was what opened my videos. This tool asks the phone as well as the
list.

It looks like this:

```
$ node src/cli.ts com.miui.videoplayer com.example.pdf
com.miui.videoplayer: think first
  THINK  Last opened 1 day ago, 40 times in all that the phone remembers
  NOTE   Also offers: videos. Other apps can do these too
  NOTE   The community list says: Recommended
  UNDO   adb shell cmd package install-existing --user 0 com.miui.videoplayer

com.example.pdf: do not remove it
  STOP   Nothing else on this phone can do this: PDF files
  NOTE   Never opened, as far as the phone remembers
  NOTE   The community list does not know it
  UNDO   adb shell cmd package install-existing --user 0 com.example.pdf
```

It removes nothing and changes nothing on the phone. When you have decided, use Canta, UAD-NG or adb.

## Use it

You need Node 24 or later, [adb](https://developer.android.com/tools/releases/platform-tools), and a phone with USB
debugging on. There is nothing else to install.

```
node src/cli.ts PACKAGE...
node src/cli.ts --json PACKAGE...
node src/cli.ts --adb C:/platform-tools/adb.exe PACKAGE...
```

To see where to start, let it go through every app the community list recommends removing:

```
node src/cli.ts --suggest
```

It prints the ones nothing speaks against, and the others with the main reason. Each is looked at on its own, and
the exit code is 0 whatever it finds.

Name the packages you want to remove together in one go. Two PDF readers that you remove at the same time cannot
stand in for each other, and the report takes that into account.

With several phones connected, set `ANDROID_SERIAL`, which adb reads itself.

Exit codes: 0 nothing speaks against it, 1 something does, 2 it could not be checked. That includes a community list that
could not be downloaded: the report still comes, and says so.

## What it looks at

| Question | Where the answer comes from | Level |
|---|---|---|
| Is it the only app for calls, messages, links, videos, PDFs or 17 other jobs? | `cmd package query-activities` | STOP |
| Is it the default for one of them, and what is left? | `resolve-activity`, `dumpsys role` | THINK |
| Do other apps load code from it? | `usesLibraryFiles` in `dumpsys package` | STOP |
| Is it your keyboard? | `settings get secure` | STOP |
| Is it on as an accessibility service, notification listener, autofill, always-on VPN, device admin or wallpaper? | `settings`, `dumpsys` | THINK |
| Does it hold a role, such as call screening, or share its identity with system parts? | `dumpsys role`, `dumpsys package` | THINK |
| Did you open it in the last 30 days? | `dumpsys usagestats` | THINK |
| Do other apps look for it by name? | `queriesPackages` in `dumpsys package` | NOTE |
| What does the community list say? | UAD-NG's list | Unsafe STOP, Expert THINK, Recommended and Advanced NOTE |
| Can it be brought back? | where its APK is | THINK if not |

All of it is read with one fixed `adb shell` command. A test checks that every part of that command only reads.

The one network request downloads the whole community list from GitHub, so nobody learns which apps you have. Turn
it off with `--no-list`. Nothing about the phone leaves your computer.

## Limits

- "Nothing found" is not "safe". Work that an app does for others in the background, without a screen, is
  mostly invisible here. Remove a few apps at a time, restart, and use the phone for a day.
- "Other apps can do these too" means they say so. Some apps offer to open every kind of file and then cannot.
- Android forgets: usage goes back months, not forever, and a phone that was just reset knows nothing.
- It looks at the main user only, not at a work profile or a second space.
- Tried on one real phone, a Xiaomi with HyperOS 3 (Android 16). `dumpsys` has no fixed format, so an older or
  different phone may answer in another way. If one of the questions gets no answer, it stops with exit code 2
  instead of guessing.

## Prior work

[Canta](https://github.com/samolego/Canta) and
[UAD-NG](https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation) remove and
restore apps, and the list this tool reads is the work of the UAD-NG community. It is downloaded when you run the
tool and is not part of this repository.

## License

MIT
