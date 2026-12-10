// Marquee remote bridge. The Android app injects this into EVERY frame (including cross-origin
// provider players) at document start, so the TV remote works the same in every player:
//
//   Remote focus inside a player:  OK / Play-Pause = play / pause
//                                  Left / Right    = skip 10s (hold: 30s steps)
//                                  Up / Down       = show the player's own controls
//                                  Back            = handled natively (leaves the player)
//   (The players' own key bindings, e.g. Up/Down = volume, are bypassed.)
//
//   Marquee page -> player:  postMessage({ __mq: 'cmd', action: 'toggle'|'play'|'pause'|'seek'|'mute', value })
//   player -> Marquee page:  postMessage({ __mq: 'state', paused, muted, currentTime, duration })
// Frames without the video forward commands and keys to their child frames, so nested embeds work.
(() => {
  if (window.__marqueeBridge) return;
  window.__marqueeBridge = 1;
  if (window === window.top) return; // the Marquee page itself handles its own keys

  const MIN_VIDEO_WIDTH = 240;
  let lastRepeatAt = 0;

  const bigVideo = () => {
    let best = null;
    let bestArea = 0;
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (r.width >= MIN_VIDEO_WIDTH && area > bestArea) {
        best = v;
        bestArea = area;
      }
    }
    return best;
  };

  const hasMedia = (v) => Boolean(v && (v.currentSrc || v.src || v.srcObject) && v.readyState > 0);

  const forwardToChildren = (data) => {
    let sent = false;
    for (const f of document.querySelectorAll('iframe')) {
      try {
        f.contentWindow && f.contentWindow.postMessage(data, '*');
        sent = true;
      } catch (e) {}
    }
    return sent;
  };

  // Players hide their controls without pointer movement; fake some over the video
  const wake = (el) => {
    const target = el || document.body;
    if (!target) return;
    const r = target.getBoundingClientRect();
    const at = { bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const t of ['pointermove', 'mousemove']) {
      try {
        target.dispatchEvent(t[0] === 'p' ? new PointerEvent(t, at) : new MouseEvent(t, at));
      } catch (e) {}
    }
  };

  // Before a player has created/loaded its video, OK presses its big centre Play button
  const clickCentre = () => {
    const x = window.innerWidth / 2;
    const y = window.innerHeight / 2;
    const el = document.elementFromPoint(x, y);
    if (!el) return false;
    if (el.tagName === 'IFRAME') return false; // the player lives one frame deeper
    const at = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y };
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      try {
        el.dispatchEvent(t[0] === 'p' ? new PointerEvent(t, at) : new MouseEvent(t, at));
      } catch (e) {}
    }
    try {
      el.click();
    } catch (e) {}
    return true;
  };

  const toggle = (v) => {
    if (v.paused || v.ended) {
      const p = v.play();
      if (p && p.catch) p.catch(() => clickCentre());
    } else {
      v.pause();
    }
  };

  const seek = (v, seconds) => {
    if (!Number.isFinite(v.duration) || v.duration <= 0) {
      v.currentTime = Math.max(0, v.currentTime + seconds);
      return;
    }
    v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + seconds));
  };

  const runCommand = (cmd) => {
    const v = bigVideo();
    if (!v || (!hasMedia(v) && cmd.action !== 'toggle' && cmd.action !== 'play')) {
      if (forwardToChildren(cmd)) return;
      if (cmd.action === 'toggle' || cmd.action === 'play') clickCentre();
      return;
    }
    switch (cmd.action) {
      case 'toggle':
        if (hasMedia(v)) toggle(v);
        else if (!forwardToChildren(cmd)) clickCentre();
        break;
      case 'play':
        if (hasMedia(v)) {
          if (v.paused) toggle(v);
        } else if (!forwardToChildren(cmd)) clickCentre();
        break;
      case 'pause':
        v.pause();
        break;
      case 'seek':
        if (typeof cmd.value === 'number') seek(v, cmd.value);
        break;
      case 'mute':
        v.muted = typeof cmd.value === 'boolean' ? cmd.value : !v.muted;
        break;
      case 'wake':
        wake(v);
        break;
      default:
        break;
    }
    wake(v);
    report();
  };

  const keyAction = (e) => {
    const k = e.key;
    const c = e.keyCode;
    if (k === 'Enter' || k === 'NumpadEnter' || k === 'Select' || k === ' ' || c === 13 || c === 23 || c === 66)
      return 'toggle';
    if (k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause' || c === 85 || c === 126 || c === 127 || c === 179)
      return 'toggle';
    if (k === 'ArrowLeft' || k === 'Left' || k === 'MediaRewind' || c === 37 || c === 21 || c === 89) return 'back';
    if (k === 'ArrowRight' || k === 'Right' || k === 'MediaFastForward' || c === 39 || c === 22 || c === 90) return 'fwd';
    if (k === 'ArrowUp' || k === 'Up' || k === 'ArrowDown' || k === 'Down' || c === 38 || c === 40 || c === 19 || c === 20)
      return 'wake';
    return null;
  };

  // Capture on window at document start: runs before any player's own key handlers
  window.addEventListener(
    'keydown',
    (e) => {
      const action = keyAction(e);
      if (!action) return;
      const v = bigVideo();
      const iframes = document.querySelectorAll('iframe').length;
      // A frame with neither a video nor child frames isn't a player: leave its keys alone
      if (!v && !iframes && action !== 'toggle') return;

      e.preventDefault();
      e.stopImmediatePropagation();

      if (action === 'back' || action === 'fwd') {
        const now = Date.now();
        if (e.repeat && now - lastRepeatAt < 160) return;
        lastRepeatAt = now;
        const step = (e.repeat ? 30 : 10) * (action === 'back' ? -1 : 1);
        runCommand({ __mq: 'cmd', action: 'seek', value: step });
        return;
      }
      if (action === 'toggle') {
        if (e.repeat) return;
        runCommand({ __mq: 'cmd', action: 'toggle' });
        return;
      }
      runCommand({ __mq: 'cmd', action: 'wake' });
    },
    true
  );

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object' || d.__mq !== 'cmd') return;
    runCommand(d);
  });

  // Report playback state to the Marquee page (whole seconds; at most ~1/s plus play/pause)
  let lastSig = '';
  const report = () => {
    const v = bigVideo();
    if (!v || !hasMedia(v)) return;
    const state = {
      __mq: 'state',
      paused: v.paused || v.ended,
      muted: v.muted,
      currentTime: Math.floor(v.currentTime || 0),
      duration: Number.isFinite(v.duration) ? Math.floor(v.duration) : 0,
    };
    const sig = `${state.paused}|${state.muted}|${state.currentTime}|${state.duration}`;
    if (sig === lastSig) return;
    lastSig = sig;
    try {
      window.top.postMessage(state, '*');
    } catch (e) {}
  };
  for (const t of ['play', 'pause', 'ended', 'volumechange', 'loadedmetadata', 'seeked']) {
    document.addEventListener(t, report, true);
  }
  setInterval(report, 1000);
})();
