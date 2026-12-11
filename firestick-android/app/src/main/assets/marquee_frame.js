// Marquee remote bridge. The Android app injects this into EVERY frame (including cross-origin
// provider players, at any nesting depth) at document start, so the TV remote works the same in
// every player:
//
//   VIDEO MODE (default, nothing highlighted)
//     OK / Play-Pause      play / pause
//     Left / Right         skip 10s (hold: 30s steps)
//     Down / Up            show the player's controls and highlight the nearest one
//   CONTROLS MODE (a player button is highlighted with a red ring)
//     arrows               move the highlight between the player's own buttons (CC, settings, volume...)
//     OK                   press it; a menu it opens (CC / quality / settings) gets the highlight
//     Up / Down on a volume control: volume up / down; Left / Right on the seek bar: skip
//     Up past the top row, or ~15s without a press, returns to VIDEO MODE (other edges stop)
//   BACK (sent by the Marquee page as cmd 'back' while a control is highlighted)
//     a player menu is open: close it and highlight the button that opened it
//     otherwise: clear the highlight (back to VIDEO MODE)
//   With nothing highlighted, Back opens Marquee's side menu (handled by the page).
//
//   Marquee page -> player:  postMessage({ __mq: 'cmd', action: 'toggle'|'play'|'pause'|'seek'|'seek-to'|'mute'|'volume'|'back'|'close-menu', value })
//   player -> Marquee page:  postMessage({ __mq: 'state', paused, muted, volume, currentTime, duration })
//                            postMessage({ __mq: 'ui-state', controlsActive, menuOpen })  (what Back should do)
// Frames without the video forward keys and commands to their player child frame.
(() => {
  if (window.__marqueeBridge) return;
  window.__marqueeBridge = 3;
  if (window === window.top) return; // the Marquee page itself handles its own keys

  // ---------- no automatic fullscreen ----------
  // Many players jump to fullscreen as soon as playback starts on Android. Keep the video in its
  // window on the Marquee page (so sources can be switched with the remote) and only allow
  // fullscreen when the user pressed the player's own fullscreen button or double-clicked the video.
  (() => {
    const FULLSCREEN_HINT = /full.?screen|maximi[sz]e|enlarge|plein.?[ée]cran|pantalla.?completa/i;
    const USER_ACTION_MS = 1500;
    let lastAction = { at: 0, target: null, type: '' };

    const remember = (e) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      lastAction = { at: Date.now(), target: path[0] || e.target, type: e.type };
    };
    for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchend', 'click', 'dblclick']) {
      window.addEventListener(t, remember, true);
    }

    const describe = (el) => {
      if (!el || el.nodeType !== 1) return '';
      const attr = (n) => el.getAttribute(n) || '';
      const cls = typeof el.className === 'string' ? el.className : attr('class');
      return [
        el.id,
        cls,
        attr('aria-label'),
        attr('title'),
        attr('data-plyr'),
        attr('data-tooltip'),
        attr('data-title'),
        attr('name'),
        el.tagName,
      ].join(' ');
    };

    // Walk up from what was pressed (crossing shadow roots) looking for a fullscreen control
    const isFullscreenControl = (el) => {
      for (let i = 0; el && i < 6; i++) {
        if (FULLSCREEN_HINT.test(describe(el))) return true;
        el = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
      }
      return false;
    };

    const userAskedForFullscreen = () => {
      if (Date.now() - lastAction.at > USER_ACTION_MS) return false;
      if (lastAction.type === 'dblclick') return true;
      return isFullscreenControl(lastAction.target);
    };

    const refuse = () => {
      try {
        return Promise.reject(new DOMException('Fullscreen only from the fullscreen button', 'NotAllowedError'));
      } catch (e) {
        return Promise.reject(new Error('Fullscreen only from the fullscreen button'));
      }
    };

    const guard = (proto, name) => {
      const original = proto && proto[name];
      if (typeof original !== 'function') return;
      try {
        Object.defineProperty(proto, name, {
          configurable: true,
          writable: true,
          value: function (...args) {
            if (userAskedForFullscreen()) return original.apply(this, args);
            return name === 'requestFullscreen' ? refuse() : undefined;
          },
        });
      } catch (e) {}
    };

    for (const name of ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen', 'mozRequestFullScreen', 'msRequestFullscreen']) {
      guard(window.Element && Element.prototype, name);
    }
    for (const name of ['webkitEnterFullscreen', 'webkitEnterFullScreen']) {
      guard(window.HTMLVideoElement && HTMLVideoElement.prototype, name);
    }
  })();

  const MIN_VIDEO_WIDTH = 240;
  const MIN_CHILD_FRAME_HEIGHT = 135;
  const CONTROLS_IDLE_MS = 15000;
  const HL = '__mq-hl';
  let lastRepeatAt = 0;
  let current = null; // highlighted player control (controls mode) or null (video mode)
  let idleTimer = 0;
  let wakeTimer = 0;
  // Open player menus (CC / quality / settings), innermost last:
  // { trigger: the control that opened it, before: controls visible before it opened }
  const menuStack = [];

  // ---------- helpers ----------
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

  const isFrameVisible = (f) => {
    const r = f.getBoundingClientRect();
    if (r.width < MIN_VIDEO_WIDTH || r.height < MIN_CHILD_FRAME_HEIGHT) return false;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
    try {
      const s = getComputedStyle(f);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
    } catch (e) {}
    return true;
  };

  const playerChildFrame = () => {
    let best = null;
    let bestArea = 0;
    for (const f of document.querySelectorAll('iframe')) {
      if (!isFrameVisible(f)) continue;
      const r = f.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        best = f;
        bestArea = area;
      }
    }
    return best;
  };

  const postToChild = (data) => {
    const f = playerChildFrame();
    if (!f || !f.contentWindow) return false;
    try {
      f.contentWindow.postMessage(data, '*');
      return true;
    } catch (e) {
      return false;
    }
  };

  const pointerAt = (el, types) => {
    const r = el.getBoundingClientRect();
    const at = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
    };
    for (const t of types) {
      try {
        el.dispatchEvent(t[0] === 'p' ? new PointerEvent(t, at) : new MouseEvent(t, at));
      } catch (e) {}
    }
  };

  const PLAYER_ROOTS =
    '.jw-wrapper,.jwplayer,.plyr,.art-video-player,.video-js,.vjs-control-bar,media-player,media-controller,[data-player],#player';

  // Players hide their controls without pointer movement; fake some over the video
  const wake = () => {
    const v = bigVideo();
    const target = v || document.body;
    if (!target) return;
    pointerAt(target, ['pointermove', 'mousemove']);
    if (v && v.parentElement) pointerAt(v.parentElement, ['pointermove', 'mousemove']);
    const root = document.querySelector(PLAYER_ROOTS);
    if (root && root !== target) pointerAt(root, ['pointermove', 'mousemove']);
  };

  const press = (el) => {
    pointerAt(el, ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup']);
    try {
      el.click();
    } catch (e) {}
  };

  // Before a player has created/loaded its video, OK presses its big centre Play button
  const clickCentre = () => {
    const x = window.innerWidth / 2;
    const y = window.innerHeight / 2;
    const el = document.elementFromPoint(x, y);
    if (!el || el.tagName === 'IFRAME') return false;
    press(el);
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
    const max = Number.isFinite(v.duration) && v.duration > 0 ? v.duration - 1 : Infinity;
    v.currentTime = Math.max(0, Math.min(max, v.currentTime + seconds));
  };

  // ---------- highlight & spatial navigation over the player's own controls ----------
  // Highlight with inline styles: page stylesheets can't reach controls inside shadow DOM
  const HL_PROPS = [
    ['outline', '3px solid #E50914'],
    ['outline-offset', '2px'],
    ['box-shadow', '0 0 0 6px rgba(229,9,20,.45)'],
  ];
  const markOn = (el) => {
    if (el.__mqSaved) return;
    el.__mqSaved = HL_PROPS.map(([prop]) => [
      prop,
      el.style.getPropertyValue(prop),
      el.style.getPropertyPriority(prop),
    ]);
    for (const [prop, val] of HL_PROPS) el.style.setProperty(prop, val, 'important');
    el.setAttribute(HL, '');
  };
  const markOff = (el) => {
    if (!el || !el.__mqSaved) return;
    for (const [prop, val, prio] of el.__mqSaved) {
      if (val) el.style.setProperty(prop, val, prio);
      else el.style.removeProperty(prop);
    }
    el.__mqSaved = null;
    el.removeAttribute(HL);
  };

  const SEL = [
    'button',
    'a[href]',
    'input:not([type=hidden])',
    'select',
    '[role=button]',
    '[role=menuitem]',
    '[role=menuitemradio]',
    '[role=menuitemcheckbox]',
    '[role=option]',
    '[role=radio]',
    '[role=checkbox]',
    '[role=switch]',
    '[role=slider]',
    '[role=tab]',
    '[tabindex]:not([tabindex="-1"])',
    '[onclick]',
  ].join(',');
  // Volume / mute controls are often plain divs: match them by label or class, unless they are
  // just a part (icon, fill bar) of a real button or slider
  const EXTRA_SEL = [
    '[aria-label*="volume" i]',
    '[aria-label*="mute" i]',
    '[title*="volume" i]',
    '[title*="mute" i]',
    '[class*="volume" i]',
    '[class*="mute" i]',
  ].join(',');
  const CORE_SEL = SEL;

  const isShown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
    const up = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 10; n = up(n), i++) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
    }
    return true;
  };

  const candidates = () => {
    const frameArea = innerWidth * innerHeight;
    const list = [];
    const all = [];
    const collect = (root, depth) => {
      for (const el of root.querySelectorAll(CORE_SEL + ',' + EXTRA_SEL)) all.push(el);
      if (depth > 4) return;
      for (const host of root.querySelectorAll('*')) {
        if (host.shadowRoot) collect(host.shadowRoot, depth + 1);
      }
    };
    collect(document, 0);
    for (const el of all) {
      if (el.tagName === 'VIDEO' || el.tagName === 'IFRAME') continue;
      if (!el.matches(CORE_SEL) && el.parentElement && el.parentElement.closest(CORE_SEL)) continue;
      if (el.disabled) continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height > frameArea * 0.4) continue; // invisible click layers over the video
      if (!isShown(el)) continue;
      list.push(el);
    }
    // Keep the innermost control when one control wraps another
    return list.filter((el) => !list.some((o) => o !== el && el.contains(o)));
  };

  const rectOf = (el) => el.getBoundingClientRect();
  const centreRect = () => {
    const v = bigVideo();
    const r = v ? v.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    return { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
  };

  const findNext = (from, dir, list) => {
    const fx = (from.left + from.right) / 2;
    const fy = (from.top + from.bottom) / 2;
    let best = null;
    let bestScore = Infinity;
    for (const el of list) {
      const r = rectOf(el);
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let main;
      let cross;
      if (dir === 'down') {
        if (cy <= fy + 4) continue;
        main = Math.max(0, r.top - from.bottom);
        cross = Math.abs(cx - fx);
      } else if (dir === 'up') {
        if (cy >= fy - 4) continue;
        main = Math.max(0, from.top - r.bottom);
        cross = Math.abs(cx - fx);
      } else if (dir === 'right') {
        if (cx <= fx + 4) continue;
        main = Math.max(0, r.left - from.right);
        cross = Math.abs(cy - fy);
      } else {
        if (cx >= fx - 4) continue;
        main = Math.max(0, from.left - r.right);
        cross = Math.abs(cy - fy);
      }
      const score = main + cross * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  };

  const clearHighlight = () => {
    markOff(current);
    current = null;
    menuStack.length = 0;
    clearTimeout(idleTimer);
    clearInterval(wakeTimer);
    reportUi();
  };

  // Tell the Marquee page what Back should do (close a player menu / clear the highlight)
  let lastUi = '';
  const reportUi = () => {
    const ui = { __mq: 'ui-state', controlsActive: Boolean(current), menuOpen: menuStack.length > 0 };
    const sig = ui.controlsActive + '|' + ui.menuOpen;
    if (sig === lastUi) return;
    lastUi = sig;
    try {
      window.top.postMessage(ui, '*');
    } catch (e) {}
  };

  // Controls of an open player menu: what is visible now that was not before it opened
  const menuScope = (frame, list) => list.filter((el) => !frame.before.has(el));

  // Drop menus that closed by themselves (e.g. after picking an option); returns the trigger of
  // the outermost menu that closed, so the highlight can go back to it
  const pruneMenus = (list) => {
    let trigger = null;
    while (menuStack.length && !menuScope(menuStack[menuStack.length - 1], list).length) {
      trigger = menuStack.pop().trigger;
    }
    return trigger;
  };

  // Run check() now and again as the page changes (DOM mutations) and at a few set times,
  // until it returns true or maxMs passes. Catches controls and menus that fade / animate in.
  const watchFor = (check, maxMs, onTimeout) => {
    let done = false;
    let debounce = 0;
    const timers = [];
    let observer = null;
    const finish = () => {
      done = true;
      clearTimeout(debounce);
      for (const t of timers) clearTimeout(t);
      if (observer) observer.disconnect();
    };
    const run = () => {
      if (done) return;
      if (check()) finish();
    };
    try {
      observer = new MutationObserver(() => {
        clearTimeout(debounce);
        debounce = setTimeout(run, 40);
      });
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded', 'open'],
      });
    } catch (e) {}
    for (const t of [90, 200, 360, 520]) if (t < maxMs) timers.push(setTimeout(run, t));
    timers.push(
      setTimeout(() => {
        if (done) return;
        run();
        if (!done) {
          finish();
          if (onTimeout) onTimeout();
        }
      }, maxMs)
    );
  };

  const isActiveOption = (el) =>
    el.getAttribute('aria-checked') === 'true' ||
    el.getAttribute('aria-selected') === 'true' ||
    (el.getAttribute('aria-current') && el.getAttribute('aria-current') !== 'false') ||
    /(^|[\s_-])(active|selected|checked|current)($|[\s_-])/i.test(
      typeof el.className === 'string' ? el.className : ''
    );

  const touchIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (menuStack.length === 0) clearHighlight(); // never drop out of an open player menu
      else touchIdle();
    }, CONTROLS_IDLE_MS);
  };

  const highlight = (el) => {
    if (current && current !== el) {
      markOff(current);
      pointerAt(current, ['pointerout', 'mouseout', 'pointerleave', 'mouseleave']);
    }
    current = el;
    markOn(el);
    pointerAt(el, ['pointerover', 'mouseover', 'pointerenter', 'mouseenter', 'pointermove', 'mousemove']);
    try {
      el.focus({ preventScroll: true });
    } catch (e) {}
    touchIdle();
    clearInterval(wakeTimer);
    wakeTimer = setInterval(() => {
      if (current) wake();
    }, 2000);
    reportUi();
  };

  const isSlider = (el) =>
    el.getAttribute('role') === 'slider' || (el.tagName === 'INPUT' && el.type === 'range');

  const isSeekSlider = (el) => {
    const text = ((el.getAttribute('aria-label') || '') + ' ' + (el.className || '')).toLowerCase();
    if (/seek|progress|time|scrub|position/.test(text)) return true;
    return el.getBoundingClientRect().width > innerWidth * 0.4;
  };

  const describe = (el) =>
    [el.getAttribute('aria-label'), el.getAttribute('title'), el.id, String(el.className && el.className.baseVal === undefined ? el.className : '')]
      .filter(Boolean)
      .join(' ');
  const isVolumeControl = (el) => {
    if (isSlider(el) && !isSeekSlider(el)) return true;
    const up = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 4; n = up(n), i++) {
      if (/volume|mute|sound|audio-?level/i.test(describe(n))) return true;
    }
    return false;
  };

  // After pressing a control: if it opened a menu (CC, quality, settings), highlight the active
  // option inside it; if the menu closed (option picked), go back to the button that opened it
  const followPopup = (pressed, before) => {
    const pr = pressed.isConnected && isShown(pressed) ? rectOf(pressed) : centreRect();
    const check = () => {
      if (current !== pressed && current !== null) return true; // the user moved on
      const after = candidates();
      const fresh = after.filter((el) => !before.has(el));
      if (fresh.length) {
        // Several new controls grouped together = a menu. A single one is usually a swapped
        // button (play -> pause) or a volume slider: just highlight it
        let l = Infinity, r = -Infinity;
        for (const el of fresh) {
          const b = rectOf(el);
          l = Math.min(l, b.left);
          r = Math.max(r, b.right);
        }
        const isMenu = fresh.length >= 2 && r - l < innerWidth * 0.6;
        let best = isMenu ? fresh.find(isActiveOption) : null;
        if (!best) {
          let bestD = Infinity;
          for (const el of fresh) {
            const b = rectOf(el);
            const d = Math.hypot(b.left + b.width / 2 - (pr.left + pr.width / 2), b.top + b.height / 2 - (pr.top + pr.height / 2));
            if (d < bestD) {
              bestD = d;
              best = el;
            }
          }
        }
        if (isMenu) menuStack.push({ trigger: pressed, before });
        if (!isMenu && pressed.isConnected && isShown(pressed)) return true; // e.g. a tooltip
        highlight(best);
        return true;
      }
      if (!pressed.isConnected || !isShown(pressed)) {
        // The pressed control is gone (an option in a menu that has now closed)
        const trigger = pruneMenus(after);
        if (trigger && trigger.isConnected && isShown(trigger)) highlight(trigger);
        else {
          const next = menuStack.length
            ? menuScope(menuStack[menuStack.length - 1], after)[0]
            : findNext(centreRect(), 'down', after);
          if (next) highlight(next);
          else clearHighlight();
        }
        return true;
      }
      return false;
    };
    watchFor(check, 700);
  };

  // Back while a player menu is open: close it (Escape, else press its button again) and put the
  // highlight back on the button that opened it. Back with just a highlight: clear it.
  const sendEscape = (target) => {
    for (const type of ['keydown', 'keyup']) {
      try {
        target.dispatchEvent(
          new KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true, composed: true })
        );
      } catch (e) {}
    }
  };
  const goBack = () => {
    if (!menuStack.length) {
      clearHighlight();
      return;
    }
    const frame = menuStack.pop();
    const stillOpen = () => menuScope(frame, candidates()).length > 0;
    const land = () => {
      const list = candidates();
      const closedTrigger = pruneMenus(list);
      const target = [frame.trigger, closedTrigger].find((el) => el && el.isConnected && isShown(el));
      if (target) highlight(target);
      else if (menuStack.length) {
        const next = menuScope(menuStack[menuStack.length - 1], list)[0];
        if (next) highlight(next);
        else clearHighlight();
      } else clearHighlight();
    };
    sendEscape(current && current.isConnected ? current : document);
    sendEscape(document);
    watchFor(
      () => {
        if (stillOpen()) return false;
        land();
        return true;
      },
      260,
      () => {
        // Escape did not close it: press the button that opened it again (toggles most menus)
        if (frame.trigger.isConnected && isShown(frame.trigger)) press(frame.trigger);
        watchFor(
          () => {
            if (stillOpen()) return false;
            land();
            return true;
          },
          400,
          land
        );
      }
    );
    reportUi();
  };

  // Small "Volume 60%" label on the video after a change
  let osdEl = null;
  let osdTimer = 0;
  const showVolume = (v) => {
    if (!document.body) return;
    if (!osdEl) {
      osdEl = document.createElement('div');
      osdEl.setAttribute('aria-hidden', 'true');
      osdEl.style.cssText =
        'position:fixed;top:24px;right:24px;z-index:2147483647;padding:10px 16px;border-radius:10px;' +
        'background:rgba(0,0,0,.75);color:#fff;font:600 18px/1.2 system-ui,sans-serif;pointer-events:none;';
    }
    if (!osdEl.isConnected) document.body.appendChild(osdEl);
    osdEl.textContent = v.muted || v.volume === 0 ? 'Muted' : `Volume ${Math.round(v.volume * 100)}%`;
    osdEl.style.display = 'block';
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => {
      if (osdEl) osdEl.style.display = 'none';
    }, 1500);
  };

  // Players with their own volume slider: move it too, so it matches the real volume
  const syncVolumeSliderInputs = (level) => {
    for (const el of candidates()) {
      if (el.tagName === 'INPUT' && el.type === 'range' && isVolumeControl(el)) {
        const min = parseFloat(el.min || '0') || 0;
        const max = parseFloat(el.max || '1') || 1;
        try {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(el, String(min + (max - min) * level));
          else el.value = String(min + (max - min) * level);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (e) {}
      }
    }
  };

  const setVideoVolume = (v, level) => {
    v.volume = level;
    v.muted = level === 0;
    syncVolumeSliderInputs(v.muted ? 0 : v.volume);
    showVolume(v);
    report();
  };

  const stepVideoVolume = (v, sign) => {
    if (!v) return;
    const base = v.muted && sign > 0 ? 0 : Number.isFinite(v.volume) ? v.volume : 1;
    setVideoVolume(v, Math.max(0, Math.min(1, Math.round((base + 0.1 * sign) * 10) / 10)));
  };

  // ---------- commands from the Marquee page ----------
  // 'seek-to' (Resume / Restart) waits until the video can seek, for up to 20s
  let pendingSeekTo = null;
  let pendingSeekToAt = 0;
  const applyPendingSeekTo = (v) => {
    if (pendingSeekTo === null) return false;
    if (Date.now() - pendingSeekToAt > 20000) {
      pendingSeekTo = null;
      return false;
    }
    if (!v || !hasMedia(v) || !Number.isFinite(v.duration) || v.duration <= 0) return false;
    const target = Math.max(0, Math.min(Math.max(0, v.duration - 1), pendingSeekTo));
    if (Math.abs((v.currentTime || 0) - target) <= 2.5) {
      pendingSeekTo = null;
      return true;
    }
    try {
      v.currentTime = target;
    } catch (e) {}
    return true;
  };

  const runCommand = (cmd) => {
    // Back: close the open player menu, else clear the highlight
    if (cmd.action === 'back' || cmd.action === 'close-menu') {
      if (menuStack.length || (cmd.action === 'back' && current)) goBack();
      else if (!bigVideo()) postToChild(cmd);
      return;
    }
    if (cmd.action === 'seek-to') {
      if (typeof cmd.value === 'number' && Number.isFinite(cmd.value)) {
        pendingSeekTo = Math.max(0, cmd.value);
        pendingSeekToAt = Date.now();
        applyPendingSeekTo(bigVideo());
        postToChild(cmd);
        report();
      }
      return;
    }
    const v = bigVideo();
    if (!v || !hasMedia(v)) {
      if (postToChild(cmd)) return;
      if (cmd.action === 'toggle' || cmd.action === 'play') clickCentre();
      return;
    }
    switch (cmd.action) {
      case 'toggle':
        toggle(v);
        break;
      case 'play':
        if (v.paused) toggle(v);
        break;
      case 'pause':
        v.pause();
        break;
      case 'seek':
        pendingSeekTo = null;
        if (typeof cmd.value === 'number') seek(v, cmd.value);
        break;
      case 'mute':
        v.muted = typeof cmd.value === 'boolean' ? cmd.value : !v.muted;
        syncVolumeSliderInputs(v.muted ? 0 : v.volume);
        showVolume(v);
        break;
      case 'volume':
        if (typeof cmd.value === 'number' && Number.isFinite(cmd.value)) {
          setVideoVolume(v, Math.max(0, Math.min(1, cmd.value)));
        }
        break;
      default:
        break;
    }
    report();
  };

  // ---------- remote keys ----------
  const keyName = (k, c) => {
    if (k === 'MediaPlayPause' || k === 'MediaPlay' || k === 'MediaPause' || c === 85 || c === 126 || c === 127 || c === 179)
      return 'playpause';
    if (k === 'MediaRewind' || c === 89) return 'rew';
    if (k === 'MediaFastForward' || c === 90) return 'ff';
    if (k === 'Enter' || k === 'NumpadEnter' || k === 'Select' || c === 13 || c === 23 || c === 66) return 'ok';
    if (k === 'ArrowLeft' || k === 'Left' || c === 37 || c === 21) return 'left';
    if (k === 'ArrowRight' || k === 'Right' || c === 39 || c === 22) return 'right';
    if (k === 'ArrowUp' || k === 'Up' || c === 38 || c === 19) return 'up';
    if (k === 'ArrowDown' || k === 'Down' || c === 40 || c === 20) return 'down';
    return null;
  };

  const seekKey = (v, sign, repeat) => {
    const now = Date.now();
    if (repeat && now - lastRepeatAt < 160) return;
    lastRepeatAt = now;
    seek(v, (repeat ? 30 : 10) * sign);
    report();
  };

  // Returns true when the key was used
  const handleKey = (name, repeat) => {
    const v = bigVideo();

    if (name === 'playpause') {
      if (repeat) return true;
      if (v && hasMedia(v)) toggle(v);
      else clickCentre();
      return true;
    }
    if (name === 'rew' || name === 'ff') {
      if (v && hasMedia(v)) seekKey(v, name === 'rew' ? -1 : 1, repeat);
      return true;
    }

    // ---- controls mode ----
    if (current && (!current.isConnected || !isShown(current))) {
      const list = candidates();
      const trigger = pruneMenus(list);
      if (trigger && trigger.isConnected && isShown(trigger)) {
        highlight(trigger);
        return true;
      }
      clearHighlight();
    }
    if (current) {
      touchIdle();
      wake();
      if (name === 'ok') {
        if (repeat) return true;
        const pressed = current;
        const before = new Set(candidates());
        press(pressed);
        followPopup(pressed, before);
        return true;
      }
      // Volume control highlighted: Up / Down change the volume (Left / Right keep moving)
      if ((name === 'up' || name === 'down') && isVolumeControl(current)) {
        stepVideoVolume(v, name === 'up' ? 1 : -1);
        return true;
      }
      // Seek bar highlighted: Left / Right skip
      if ((name === 'left' || name === 'right') && isSlider(current) && isSeekSlider(current)) {
        if (v && hasMedia(v)) seekKey(v, name === 'left' ? -1 : 1, repeat);
        return true;
      }
      const list = candidates();
      pruneMenus(list);
      if (menuStack.length) {
        // Inside a player menu: move between its options only (Back closes it)
        const next = findNext(rectOf(current), name, menuScope(menuStack[menuStack.length - 1], list));
        if (next) highlight(next);
        return true;
      }
      const next = findNext(rectOf(current), name, list);
      if (next) highlight(next);
      else if (name === 'up') clearHighlight(); // Up past the top row: back to video mode
      // other edges: stay put, so a press never seeks or pauses by accident
      return true;
    }

    // ---- video mode ----
    if (name === 'ok') {
      if (repeat) return true;
      if (v && hasMedia(v)) toggle(v);
      else clickCentre();
      return true;
    }
    if (name === 'left' || name === 'right') {
      if (v && hasMedia(v)) seekKey(v, name === 'left' ? -1 : 1, repeat);
      return true;
    }
    // up / down: show the controls, then highlight the nearest one in that direction
    // (right away if they are already showing, else as soon as they fade in)
    wake();
    const tryHighlight = () => {
      if (current) return true;
      const next = findNext(centreRect(), name, candidates());
      if (next) highlight(next);
      return Boolean(next);
    };
    if (!tryHighlight()) watchFor(tryHighlight, 700);
    return true;
  };

  // Keys this script used: their keyup / keypress are swallowed too (many players change
  // volume or seek on key release, which would otherwise still reach them)
  const usedKeys = new Set();
  const swallowRelease = (e) => {
    const id = e.keyCode || e.key;
    if (!usedKeys.has(id)) return;
    if (e.type === 'keyup') usedKeys.delete(id);
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keyup', swallowRelease, true);
  window.addEventListener('keypress', swallowRelease, true);

  window.addEventListener(
    'keydown',
    (e) => {
      const name = keyName(e.key, e.keyCode);
      if (!name) return;
      const hasVideo = Boolean(bigVideo());
      if (!hasVideo) {
        // Not the player frame itself: pass the key to the player frame inside it
        if (playerChildFrame()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          usedKeys.add(e.keyCode || e.key);
          postToChild({ __mq: 'key', name, repeat: e.repeat });
          return;
        }
        // Player still starting: OK presses its big Play button; arrows move between any
        // visible overlay controls, and never leave the player
        if (name !== 'ok' && name !== 'playpause' && !current && candidates().length === 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          usedKeys.add(e.keyCode || e.key);
          return;
        }
      }
      if (handleKey(name, e.repeat)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        usedKeys.add(e.keyCode || e.key);
      }
    },
    true
  );

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.__mq === 'cmd') {
      runCommand(d);
    } else if (d.__mq === 'key' && typeof d.name === 'string') {
      if (!bigVideo() && playerChildFrame()) {
        postToChild(d);
        return;
      }
      handleKey(d.name, Boolean(d.repeat));
    }
  });

  // ---------- playback state to the Marquee page ----------
  let lastSig = '';
  const report = () => {
    const v = bigVideo();
    if (!v || !hasMedia(v)) return;
    if (pendingSeekTo !== null) applyPendingSeekTo(v);
    const state = {
      __mq: 'state',
      paused: v.paused || v.ended,
      muted: v.muted,
      volume: Math.round((v.volume || 0) * 100) / 100,
      currentTime: Math.floor(v.currentTime || 0),
      duration: Number.isFinite(v.duration) ? Math.floor(v.duration) : 0,
    };
    const sig = `${state.paused}|${state.muted}|${state.volume}|${state.currentTime}|${state.duration}`;
    if (sig === lastSig) return;
    lastSig = sig;
    try {
      window.top.postMessage(state, '*');
    } catch (e) {}
  };
  for (const t of ['play', 'pause', 'ended', 'volumechange', 'loadedmetadata', 'canplay', 'playing', 'seeked']) {
    document.addEventListener(t, report, true);
  }
  setInterval(report, 1000);
})();
