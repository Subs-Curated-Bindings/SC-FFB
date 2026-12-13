# SC FFB: force feedback for Star Citizen

**Status:** a Windows app for the [MOZA AB6](https://subliminal.gg/mysetup#force-feedback), tested in real flights on
Star Citizen **LIVE 4.10**. Download it from the [Releases page](https://github.com/Subs-Curated-Bindings/SC-FFB/releases/latest).
**Star Citizen 5.0** (CIG's official Telemetry, from PTU 5.0.205) needs the next version, which reads 5.0's feed
with your telemetry passphrase. It connects to the 5.0 PTU; flights on 5.0 are still being tested.

Star Citizen has a built-in telemetry feed: your ship's speed, G load, boost, warnings, weapons and more, sent live to
your own PC. This bridge reads that feed and turns it into forces on a [MOZA AB6](https://subliminal.gg/mysetup#force-feedback) force-feedback flight base.

It only reads from the game and never sends anything into it. It's a fan project, not affiliated with Cloud Imperium
Games or MOZA.

## What you feel

The stick stays limp until your ship powers up. Then:

- **Flight**: a centering spring, engine spool-up and spool-down, and an idle hum. In atmosphere it gets heavier and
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
- **Landing**: a touchdown impact that gets harder *and longer* the faster you were sinking, a rebound, a second
  hit when the struts bottom out on a slam, and a shudder after a hard landing.
- **Landing gear**: the doors' "duh-dum", a strut buzz that builds until the gear locks, and a thump at the lock
  (heavier going down than up). Each ship's gear travel time is measured on its first full cycle and kept in
  `ship-timings.json`, so the build-up peaks right at the lock on a 1.7 s Prowler and a 5.9 s Aurora Mk II alike.
- **VTOL**: the nacelles swinging under load (a smooth push that swells and eases off: back on deploy, forward on
  retract), a low groan while they move and a soft settle. In VTOL mode, a thrum near the ground and an airflow
  buffet when flying fast.
- **Ship size** (optional, `size-scale`): big ships rumble less and lower than fighters. Thrusters, boost and buffet
  are scaled by the ship's length from `ships.json`; a Constellation Mk V gets about half a Gladius's rumble, at a
  lower frequency. Off by default.
- **Ship systems**: rough running with damaged thrusters, low-fuel coughs, and stutters as boost runs dry.
- **Quantum travel**: a shove on entry, a drone during the jump, and a lurch on exit.

## What you need

- Windows 10 or 11, and a **[MOZA AB6](https://subliminal.gg/mysetup#force-feedback)** flight base. The AB9 is untested.
- **MOZA Cockpit** running, with the base in **Telemetry** or **Integrated** mode. DirectInput mode ignores the
  bridge.
- In Cockpit, **Basic Settings**: Spring, Damper, Inertia and Friction at 0; Overall Force Feedback Intensity and Game
  Force Feedback Gain at 100. **Advanced Settings**: Adaptive Centering Compensation off (or Effect Strength 0).
  Cockpit's own effects are always on and add to the bridge's forces: at Spring 100 the bridge can barely move the
  stick, and the stick never goes limp in a menu. Check these after a firmware update or a power cut: they can reset.
- **Star Citizen's telemetry switched on.** It's off by default.
  - **5.0 and later:** in the game, open **Options > Comms, FOIP, VR & Head Tracking** and scroll to the end. Set
    **Game Telemetry** to **Yes**. Click **Game Telemetry Passphrase** to copy it, and paste it into SC FFB's settings
    under **General**. Leave **Local Services Access** on **Local Only**. SC FFB doesn't need **Game Telemetry Actions**
    (it never sends anything to the game) or **Game Telemetry Debug Info**. If you click **Regenerate** in the game,
    paste the new passphrase into SC FFB again: the tray says so when the game refuses the old one.
  - **LIVE 4.10:** run this once in PowerShell, then restart the RSI Launcher. 4.10 has no passphrase.

    ```
    setx GRPC_CLIENT_SERVER_ENABLED true
    ```

## Install

1. Download `SC-FFB-Setup-<version>.exe` from the [latest release](https://github.com/Subs-Curated-Bindings/SC-FFB/releases/latest)
   and run it. The installer isn't code-signed yet, so Windows may say "Windows protected your PC": click
   **More info**, then **Run anyway**.
2. SC FFB starts in the system tray, and the settings window opens the first time. Pick what your stick's left/right
   does (roll or yaw), and click **Press your trigger** to set your fire buttons.
3. The first start downloads MOZA's free SDK from MOZA's own site (about 100 MB, once), and reads the telemetry schema
   out of your installed game (once per patch). SC FFB ships neither: they are MOZA's and CIG's files.
4. Start Star Citizen and get in a seat. SC FFB connects on its own, and copes with the base being switched off and
   on.

Right-click the tray icon for Start, Stop, Settings, Open log, Start with Windows and Quit. SC FFB updates itself:
when a new version is out, it downloads it and installs it the next time you quit. Stopping or quitting releases the
stick within 0.6 seconds, even if the app crashes.

## Settings

The settings window has a menu on the left (General, Your stick, Flight inputs, Forces, Stream overlay, Other bases,
About) and a search box over every page. Every force has its own strength, from off to full, under **Forces**.
**Master** (under General) is a hard ceiling over everything; start at 50% if you're unsure. Saving restarts the engine with the new settings. The installed app keeps
its settings, log and the MOZA SDK in `%APPDATA%\SC FFB`.

### Stream overlay

For streamers: an OBS browser source that shows chat what the stick is doing. A dot shows where your stick is (the
joystick the game sees, so after any Joystick Gremlin curves), an arrow shows the push SC FFB is giving it, a ring
shows how stiff the centering is, and hits flash as red rings. There's also a G meter and a short list of events
(TAKING FIRE, MISSILE STRIKE, BOOST, ...). The background is transparent.

Switch it on under **Stream overlay** in the settings and Save. SC FFB then serves the overlay on your local network,
by default on port 2943. In OBS, add a **Browser** source with the URL the settings window shows (for example
`http://192.168.1.10:2943/`), about 420 x 520. If OBS runs on a second PC, Windows asks once to allow SC FFB on
private networks: allow it. The overlay is read-only and only carries the stick position, the forces and those
event names: never your passphrase, name, location or anything else from the game.

### Flight inputs

The game tells SC FFB how hard a G pull is, but not which way it goes: a retro-thrust stop (thrown forward, red-out)
looks the same as a flip-and-burn (pushed into the seat, blackout), and a pull-up the same as a push-over. Your own
inputs say which way. Under **Flight inputs**, click **Detect** next to each one and move or press it within 5 seconds:

- **Stick pitch:** pull the stick all the way back.
- **Forward thrust:** push your throttle (or strafe-forward axis) all the way forward.
- **Space brake** and **Boost** (optional): press the button.

SC FFB takes the axis that moved most, or the first button pressed, on any game controller Windows sees. It reads
every button and axis (vJoy has 128 buttons and 8 axes: X, Y, Z, Rx, Ry, Rz, Slider, Dial). With Joystick Gremlin
and HidHide, those are the vJoy devices, the same ones the game sees, and **vJoy 1** is Gremlin's virtual joystick 1.
It sets **Invert** for you when the axis moved the other way; the bar under each one shows what SC FFB reads. For a
button, press it and let go: vJoy only reports after something on it changes, so the release is what tells the button
apart from switches that stay on. Save to use them. For now SC FFB only reads these inputs; no force uses them yet.

The settings list the controllers SC FFB can see. Pick the devices Star Citizen flies by: with Joystick Gremlin,
those are its vJoy devices, which carry your stick and throttle after Gremlin's curves, not the real hardware that
HidHide hides. Only if you fly a device directly and it isn't in the list, add SC FFB (`SC FFB.exe` in its install
folder) to HidHide's Applications list.

## How it works, and what we learned

- `telemetry.py` reads the feed. `schema.py` reads the feed's schema out of your `StarCitizen.exe`.
- `flight.py`, `guns.py`, `damage.py`, `countermeasures.py` and `systems.py` turn game state into forces.
- `moza.py` is the only file that talks to the base. `bridge.py` ties it all together.
- **`FINDINGS.md`** has everything measured on real hardware and real flights: what each base command really does,
  and which telemetry fields move, lie or never change. **Read it before changing behavior.**
- `research/` has the measurement scripts behind those findings.
- `tests/` replays recorded flights to a fake base, so you can compare two versions command by command without the
  game or the stick.

## Other force-feedback bases

Wanted. Everything base-specific lives in `moza.py`. A new base needs a file with the same few methods: register an
effect, start and stop it, and set a constant push, a vibration, or a spring or damper on one axis. Bases that show up
in Windows as a standard DirectInput force-feedback joystick (FFBeast, VIRPIL's VPC ATLAS, and others) could share
one generic backend. If you have one, open an issue.

## Running from source

There are two versions with the same behavior. Run one or the other, never both: two programs driving the base at
once is unsafe. If the installed app is running, quit it from the tray first.

### Settings when running from source

Copy `settings.example.json` to `settings.json`, and set `stick-x` and your fire buttons (`tools/joybuttons.py`
shows which button you pull). Every force is a strength from 0 (off) to 1 (full). The same names work as
command-line flags (`--spring 0.4`), and a flag beats the file. To stop, press Ctrl+C.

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
- `--input-log inputs.csv` (JavaScript engine only) writes the flight inputs and the stick's x/y about 20 times a
  second, with UTC `HH:MM:SS.mmm` times, to line up with the game's telemetry and screen recordings. Pitch and
  thrust are -1 to 1 (+ = stick pulled back, + = forward thrust), brake and boost 1 or 0, blank when not set up.
  The inputs themselves are `pitch-device`, `pitch-axis`, `pitch-invert`, `thrust-device`, ..., `brake-device`,
  `brake-button`, `boost-device`, `boost-button` (device `vjoy-1` etc., empty = not set up), set by the settings
  window's Detect. `node tools/hid-inputs.cjs` lists the game controllers SC FFB sees and prints what you move;
  `node tools/hid-inputs.cjs --detect button` (or `axis`) runs the settings window's Detect in the terminal.
- `npm test` runs the unit tests in `app/test/`: Detect's choosing logic, with fake joysticks, and the settings
  window's menu, pages and search in a hidden Electron window (every setting saves unchanged whichever page is open).

## Your data

SC FFB reads your game's telemetry on your own PC and turns it into forces on your base. It sends none of it
anywhere: no accounts, no analytics. It keeps only its settings (your passphrase included) and a log of what it
did in `%APPDATA%\SC FFB` on your PC; the log never holds the passphrase. Delete that folder to remove everything.
If you switch on the stream overlay, it also serves the stick position and forces (nothing else) on your local
network. It goes online for two things only: MOZA's SDK download from MOZA's site, and the update check on this GitHub repo.
Support and privacy questions: open an [issue](https://github.com/Subs-Curated-Bindings/SC-FFB/issues).

## Credits

The MOZA unit conventions were confirmed against
[torobucks/ACE8FFBMozaDirect](https://github.com/torobucks/ACE8FFBMozaDirect) (MIT).

The touchdown, landing gear and VTOL effects and the ship-size scaling were contributed by
[pinadesign](https://github.com/pinadesignjp), ported from its
[starcitizen-moza-ffb](https://github.com/pinadesignjp/starcitizen-moza-ffb) and tuned on an AB6.

Ship lengths in `ships.json` come from the [Star Citizen Wiki API](https://api.star-citizen.wiki) (via the ilus.app
ship catalog).

## License

GPL-3.0: use it, change it and share it, but if you share a changed version, share its code too. See `LICENSE`.

Not included, and not covered by this license: MOZA's SDK (downloaded from MOZA on first run) and Star Citizen's telemetry schema (read from your own copy of the game).
