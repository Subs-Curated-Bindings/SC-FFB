# SC FFB: force feedback for Star Citizen

**Status:** working on the [MOZA AB6](https://subliminal.gg/mysetup#force-feedback), and run from source. This is the Python version, tested in real flights. A
one-click Windows app (Electron, with an installer and automatic updates) is being built from it.

Star Citizen has a built-in telemetry feed: your ship's speed, G load, boost, warnings, weapons and more, sent live to
your own PC. This bridge reads that feed and turns it into forces on a [MOZA AB6](https://subliminal.gg/mysetup#force-feedback) force-feedback flight base.

It only reads from the game and never sends anything into it. It's a fan project, not affiliated with Cloud Imperium
Games or MOZA.

## What you feel

The stick stays limp until your ship powers up. Then:

- **Flight**: a centring spring, engine spool-up and spool-down, and an idle hum. In atmosphere it gets heavier and
  resists fast moves.
- **G load**: the stick loads up as you pull. It reaches full strength at your ship's own G limit.
- **Boost and acceleration**: a push, and a rumble while boosting.
- **Thrusters**: a rumble that follows how hard you burn.
- **Atmosphere**: buffet at speed in thick air.
- **Guns**: a buzz at the real fire rate. Cannons kick once per shot.
- **Taking fire**: jolts.
- **Missiles**: warning pulses on lock and when one is inbound, and a big blast when one hits.
- **Your own missile**: a jolt as it leaves the rail.
- **Countermeasures**: flare pops and chaff thumps.
- **Crashes**: a knock on impact, and a tumble when you're destroyed.
- **Landing**: a touchdown thump (harder the faster you were sinking), and the landing gear's whirr and clunk.
- **Ship systems**: rough running with damaged thrusters, low-fuel coughs, and stutters as boost runs dry.
- **Quantum travel**: a shove on entry, a drone during the jump, and a lurch on exit.

## What you need

- Windows 10 or 11, and a **[MOZA AB6](https://subliminal.gg/mysetup#force-feedback)** flight base. The AB9 is untested.
- **MOZA Cockpit** running, with the base in **Telemetry** or **Integrated** mode. DirectInput mode ignores the
  bridge.
- In Cockpit, set **Spring to 0** and overall strength to 100. Cockpit's own spring and damper are always on and add
  to the bridge's forces. At Spring 100 the bridge can barely move the stick. Check these after a firmware update or
  a power cut: they can reset.
- **Star Citizen's telemetry switched on.** It's off by default. On LIVE 4.10, run this once in PowerShell, then
  restart the RSI Launcher:

  ```
  setx GRPC_CLIENT_SERVER_ENABLED true
  ```

## First run

1. Copy `settings.example.json` to `settings.json`, and set `stick-x` and your fire buttons. To find your fire
   buttons, run `tools/joybuttons.py` and pull the trigger.
2. Start the bridge. The first run downloads MOZA's free SDK from MOZA's own site (about 100 MB, once), and reads the
   telemetry schema out of your installed game (once per patch). This project ships neither: they are MOZA's and
   CIG's files.
3. Start Star Citizen and get in a seat. The bridge connects on its own. It also copes with the base being switched
   off and on.

To stop the bridge, press Ctrl+C. All forces end within 0.6 seconds, even if it crashes.

## Settings

Every force has its own strength from 0 (off) to 1 (full), in `settings.json`. `master` is a hard ceiling over
everything; start at 0.5 if you're unsure. The same names work as command-line flags (`--spring 0.4`), and a flag
beats the file.

## How it works, and what we learned

- `telemetry.py` reads the feed. `schema.py` reads the feed's schema out of your `StarCitizen.exe`.
- `flight.py`, `guns.py`, `damage.py`, `countermeasures.py` and `systems.py` turn game state into forces.
- `moza.py` is the only file that talks to the base. `bridge.py` ties it all together.
- **`FINDINGS.md`** has everything measured on real hardware and real flights: what each base command really does,
  and which telemetry fields move, lie or never change. **Read it before changing behaviour.**
- `research/` has the measurement scripts behind those findings.
- `tests/` replays recorded flights to a fake base, so you can compare two versions command by command without the
  game or the stick.

## Other force-feedback bases

Wanted. Everything base-specific lives in `moza.py`. A new base needs a file with the same few methods: register an
effect, start and stop it, and set a constant push, a vibration, or a spring or damper on one axis. Bases that show up
in Windows as a standard DirectInput force-feedback joystick (FFBeast, VIRPIL's VPC ATLAS, and others) could share
one generic backend. If you have one, open an issue.

## Running from source

There are two versions with the same behaviour. Run one or the other, never both: two programs driving the base at
once is unsafe.

### Python (the tested reference)

Needs Python 3.10 or later.

```
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python bridge.py
```

### JavaScript (the Windows app, in `app/`)

Needs Node.js 22 or later.

```
cd app
npm install
node engine/bridge.cjs
npm start
npm run dist
```

- `node engine/bridge.cjs` runs the engine on its own, with the same flags as `bridge.py`. It uses the repo folder
  for `settings.json`, the schema cache and the MOZA SDK, like the Python version, but logs to `sc-ffb.log`.
- `npm start` runs the app: a tray icon with Start, Stop, Settings, Open log and Start with Windows. The app keeps
  its settings, log and SDK download in `%APPDATA%\SC FFB`.
- `npm run dist` builds the installer in `app/release/`, without MOZA's SDK. It publishes nothing.
- `--fake` logs every base command instead of sending it, in both the engine and the app.
- `node app/tools/compare-logs.cjs before.log after.log` compares two replay logs (see `tests/README.md`).

## Credits

The MOZA unit conventions were confirmed against
[torobucks/ACE8FFBMozaDirect](https://github.com/torobucks/ACE8FFBMozaDirect) (MIT).

## Licence

GPL-3.0: use it, change it and share it, but if you share a changed version, share its code too. See `LICENSE`.

Not included, and not covered by this licence: MOZA's SDK (downloaded from MOZA on first run) and Star Citizen's telemetry schema (read from your own copy of the game).
