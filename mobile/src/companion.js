/**
 * Entry point of the iPhone app (docs/IPHONE-APP.md): the Android app's screens in the phone's browser, on the PC's own
 * data. server.js serves it at /app with this file as a module (scripts/iphone-page.cjs), no build step.
 *
 * Unlike the Android app there is no phone database, sync, Bluetooth or recorder: js/ talks to the PC's /api/ routes as
 * the PC page does, and the PC tells every open page when something changed. Riding stays on the PC (`shell.companion`).
 *
 * As a module it runs after js/ has defined VeloApp and before DOMContentLoaded makes window.app.
 */
import { installShell } from './native-shell.js';
import { installIcons } from './native-icons.js';
import { installScene } from './native-scene.js';
import { installHistory } from './native-history.js';
import { installRideTab } from './native-today.js';
import { installTrainTab } from './native-train.js';
import { installTraining } from './native-training.js';
import { installProgressTab } from './native-progress.js';
import { installYou } from './native-you.js';
import { installUiPolish } from './native-ui.js';

export const RIDE_ON_PC = 'Rides start on your PC. Open Apex Velo there to ride this workout.';

/** What the PC page does and this one does not: riding, driving the phone remote, and downloads iPhones have no place for. */
export function patchApp(P, win = window) {
  P.loadWorkoutObjectIntoCockpit = function () { this.showToast(RIDE_ON_PC, 'info'); };
  P.openHardwareLab = function () { this.showToast('Devices are paired on your PC, where you ride.', 'info'); };
  // The PC page publishes the ride for the phone remote and carries out its commands; a second page must not.
  P.initRemoteView = function () { this.remoteTrace = []; this.remoteLastTraceSecond = -1; this._remoteEnabled = false; };
  // Files go to the share sheet (Files, AirDrop, Garmin Connect, Strava).
  const save = P.downloadBlob;
  P.downloadBlob = async function (filename, blob) {
    const file = new win.File([blob], filename, { type: blob.type || 'application/octet-stream' }), nav = win.navigator;
    if (nav.canShare && nav.canShare({ files: [file] })) {
      try { await nav.share({ files: [file], title: filename }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    save.call(this, filename, blob);
  };
  P.downloadFile = function (filename, content, type) { return this.downloadBlob(filename, new Blob([content], { type })); };
}

/** Lifts the coach's message box over the on-screen keyboard: iOS lays the keyboard over the page without resizing it. */
function followKeyboard(win) {
  const vv = win.visualViewport, root = win.document.documentElement;
  if (!vv) return;
  const fit = () => {
    const covered = Math.round(win.innerHeight - vv.height - vv.offsetTop), open = vv.scale < 1.05 && covered > 120;
    root.style.setProperty('--av-keyboard', open ? `${covered}px` : '0px');
    root.classList.toggle('av-keyboard', open);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
}

const getJson = async (url) => { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

if (typeof window !== 'undefined' && document.documentElement.classList.contains('apex-companion')) {
  /* global VeloApp */
  patchApp(VeloApp.prototype);
  document.body.classList.add('apex-native');
  installIcons(document);
  const shell = installShell({ companion: true });
  const native = window.ApexNative = { platform: 'iphone', shell };
  native.scene = installScene({ shell });
  native.history = installHistory(shell);
  native.rideTab = installRideTab({ shell });
  native.training = installTraining({ shell });
  native.trainTab = installTrainTab({ shell, rideTab: native.rideTab });
  native.progressTab = installProgressTab({ shell });
  installYou({ shell, services: { ai: { status: () => getJson('api/coach/status') }, strava: { status: () => getJson('api/strava/status') } } });
  installUiPolish({ shell });
  followKeyboard(window);
}
