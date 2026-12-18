// Marquee remote bridge. The Android app injects this into EVERY frame (including cross-origin
// provider players, at any nesting depth) at document start, so the TV remote works the same in
// every player:
//
//   VIDEO MODE (default, nothing highlighted)
//     OK / Play-Pause      play / pause
//     Left / Right         skip 10s (hold: 30s steps)
//     Down / Up            show the player's controls and highlight Play / Pause (else the nearest one)
//   CONTROLS MODE (a player button is highlighted with a red ring)
//     arrows               move the highlight between the player's own buttons (CC, settings, volume...)
//     OK                   press it; a menu it opens (CC / quality / settings) gets the highlight
//                          (on its selected option, else its top one)
//     Up / Down on a volume slider: volume up / down (a mute / volume button is a plain button)
//     a control that disappears (the big Play button once playing, controls fading out) returns
//     to VIDEO MODE, unless one took its place (play -> pause): never a jump to a random control
//     Seek bar: Left / Right move on to the buttons; OK switches to seeking (Left / Right
//     skip; OK again or Up / Down stop), so the long bar never traps the highlight
//     Ads: their X / Close / Skip ad buttons can be highlighted and pressed like any control
//     Up past the top row, or ~15s without a press, returns to VIDEO MODE (other edges stop)
//   BACK (sent by the Marquee page as cmd 'back' while a control is highlighted)
//     a player menu is open: close it and highlight the button that opened it
//     an ad is showing: press its X once (an ad frame over the video is hidden instead)
//     otherwise: clear the highlight (back to VIDEO MODE), letting go of the control's hover and focus
//   With nothing highlighted, Back opens Marquee's side menu (handled by the page).
//
//   Marquee page -> player:  postMessage({ __mq: 'cmd', action: 'toggle'|'play'|'pause'|'seek'|'seek-to'|'mute'|'volume'|'back'|'close-menu', value })
//   player -> Marquee page:  postMessage({ __mq: 'state', paused, muted, volume, currentTime, duration })
//                            postMessage({ __mq: 'ui-state', controlsActive, menuOpen })  (what Back should do)
// Frames without the video forward keys and commands to their player child frame.
(() => {
  if (window.__marqueeBridge) return;
  window.__marqueeBridge = 4;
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
  let seekAdjust = false; // seek bar highlighted and OK pressed: Left / Right skip
  let lastRect = null; // where the highlight was, to land nearby if that control disappears
  let homeTimer = 0;
  let homeMisses = 0;
  let adShowing = false;
  const triedAds = new Set(); // ad close buttons already pressed once (never block Back twice)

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

  // ---------- ad / pop-up close buttons ----------
  // Ads put an X over the video, often a plain picture or box that only reacts to a mouse
  // click. Recognise those by label or class so the remote can reach and press them.
  const CLOSE_TEXT =
    /^(x|×|✕|✖|╳|⨯|close|close ad|close ads|close this ad|dismiss|skip ad|skip ads|skip this ad|no thanks)$/i;
  const CLOSE_HINT = /(^|[\s_-])(close|closer|dismiss|btn-?close|close-?(btn|button|icon|ad|ads))($|[\s_-])/i;
  const classText = (el) =>
    typeof el.className === 'string' ? el.className : (el.getAttribute && el.getAttribute('class')) || '';
  const looksLikeClose = (el) => {
    const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('alt') || '').trim();
    if (label && label.length <= 20 && CLOSE_TEXT.test(label)) return true;
    if (el.childElementCount <= 1) {
      const text = (el.textContent || '').trim();
      if (text && text.length <= 16 && CLOSE_TEXT.test(text)) return true;
    }
    return CLOSE_HINT.test((el.id || '') + ' ' + classText(el));
  };
  // Really on top at its centre, not covered by something else
  const isOnTop = (el) => {
    const r = el.getBoundingClientRect();
    let hit = null;
    try {
      const root = el.getRootNode();
      hit = (root && root.elementFromPoint ? root : document).elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    } catch (e) {}
    if (!hit) return false;
    if (hit === el || el.contains(hit)) return true;
    // An X that lets clicks through (pointer-events: none) to its close wrapper
    for (let n = el.parentElement, i = 0; n && i < 3; n = n.parentElement, i++) if (n === hit) return true;
    return false;
  };
  const adKey = (el) => {
    const r = el.getBoundingClientRect();
    return [el.tagName, classText(el), el.getAttribute('aria-label') || '', Math.round(r.left / 20), Math.round(r.top / 20)].join('|');
  };
  const closeButtons = () => {
    const out = [];
    const walk = (root, depth) => {
      for (const el of root.querySelectorAll('button,a,div,span,i,img,svg,[role=button]')) {
        if (!looksLikeClose(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.width > 220 || r.height > 120) continue;
        if (!isShown(el) || !isOnTop(el)) continue;
        out.push(el);
      }
      if (depth > 4) return;
      for (const host of root.querySelectorAll('*')) if (host.shadowRoot) walk(host.shadowRoot, depth + 1);
    };
    try {
      walk(document, 0);
    } catch (e) {}
    // The innermost match: events sent to it also reach a clickable wrapper
    return out.filter((el) => !out.some((o) => o !== el && el.contains(o)));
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
    for (const el of closeButtons()) if (!list.includes(el)) list.push(el);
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
      // Sideways distance is to the control's nearest edge, so a long control (the seek bar)
      // straight above or below counts as in line, not as far away as its middle
      const offX = Math.max(0, r.left - fx, fx - r.right);
      const offY = Math.max(0, r.top - fy, fy - r.bottom);
      if (dir === 'down') {
        if (cy <= fy + 4) continue;
        main = Math.max(0, r.top - from.bottom);
        cross = offX;
      } else if (dir === 'up') {
        if (cy >= fy - 4) continue;
        main = Math.max(0, from.top - r.bottom);
        cross = offX;
      } else if (dir === 'right') {
        if (cx <= fx + 4) continue;
        main = Math.max(0, r.left - from.right);
        cross = offY;
      } else {
        if (cx >= fx - 4) continue;
        main = Math.max(0, from.left - r.right);
        cross = offY;
      }
      const score = main + cross * 2.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  };

  // Let go of a control completely: our ring, the player's own hover state (a volume slider that
  // pops out on hover stays open otherwise) and its keyboard focus (players draw their own ring)
  const release = (el) => {
    if (!el) return;
    markOff(el);
    pointerAt(el, ['pointerout', 'mouseout', 'pointerleave', 'mouseleave']);
    try {
      el.blur();
    } catch (e) {}
    try {
      const a = document.activeElement;
      if (a && a !== document.body && a.tagName !== 'IFRAME' && typeof a.blur === 'function') a.blur();
    } catch (e) {}
  };

  const clearHighlight = () => {
    release(current);
    current = null;
    seekAdjust = false;
    menuStack.length = 0;
    clearTimeout(idleTimer);
    clearInterval(wakeTimer);
    clearInterval(homeTimer);
    reportUi();
  };

  // Tell the Marquee page what Back should do (close a player menu / clear the highlight)
  let lastUi = '';
  const reportUi = () => {
    // An ad counts as an open menu, so Back comes here first and closes it
    const ui = {
      __mq: 'ui-state',
      controlsActive: Boolean(current) || adShowing,
      menuOpen: menuStack.length > 0 || adShowing,
    };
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
    if (current !== el) seekAdjust = false;
    current = el;
    lastRect = el.getBoundingClientRect();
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
    clearInterval(homeTimer);
    homeMisses = 0;
    homeTimer = setInterval(keepHighlightVisible, 500);
    if (isSlider(el) && isSeekSlider(el)) showOsd('OK, then ◀ ▶ to seek');
    reportUi();
  };

  // The highlighted control vanished (menu closed, list redrawn): put the highlight back on the
  // button that opened the menu, else on the control nearest to where it was
  const nearestTo = (rect, list) => {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let best = null;
    let bestD = Infinity;
    for (const el of list) {
      const r = el.getBoundingClientRect();
      const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
      if (d < bestD) {
        bestD = d;
        best = el;
      }
    }
    return best;
  };
  // Outside a menu, only a control that took the old one's place (play -> pause) keeps the
  // highlight: never jump to some other control (volume, CC) the user did not choose
  const SAME_SPOT_PX = 48;
  const inSameSpot = (rect, list) => {
    const el = nearestTo(rect, list);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - (rect.left + rect.width / 2), r.top + r.height / 2 - (rect.top + rect.height / 2));
    return d <= SAME_SPOT_PX ? el : null;
  };
  const rehome = () => {
    const list = candidates();
    const trigger = pruneMenus(list);
    const target =
      (trigger && trigger.isConnected && isShown(trigger) ? trigger : null) ||
      (menuStack.length ? menuScope(menuStack[menuStack.length - 1], list)[0] : null) ||
      (lastRect ? inSameSpot(lastRect, list) : null);
    if (target) highlight(target);
    else clearHighlight();
  };
  function keepHighlightVisible() {
    if (!current) return;
    if (current.isConnected && isShown(current)) {
      homeMisses = 0;
      lastRect = current.getBoundingClientRect();
      return;
    }
    // Two misses in a row (1s), so a control that only flickers during an animation keeps it
    homeMisses += 1;
    if (homeMisses >= 2) rehome();
  }

  // Seek bar highlighted, Left / Right: go to the first / last button of the row next to it
  const rowEnd = (from, dir, list) => {
    const fr = from.getBoundingClientRect();
    const fy = fr.top + fr.height / 2;
    const others = list.filter((el) => el !== from && !(isSlider(el) && isSeekSlider(el)));
    if (!others.length) return null;
    const dy = (el) => {
      const r = el.getBoundingClientRect();
      return Math.abs(r.top + r.height / 2 - fy);
    };
    const nearest = Math.min(...others.map(dy));
    const row = others.filter((el) => dy(el) <= nearest + 24);
    row.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    return dir === 'left' ? row[0] : row[row.length - 1];
  };

  const MENU_HINT =
    /setting|caption|subtitle|(^|[\s_-])cc($|[\s_-])|quality|audio|speed|playback|language|track|gear|cog|menu|more|option|server|source/i;
  const isMenuTrigger = (el) => {
    const popup = el.getAttribute('aria-haspopup');
    if (popup && popup !== 'false') return true;
    if (el.hasAttribute('aria-expanded')) return true;
    return MENU_HINT.test(describe(el));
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

  // The control bar's play / pause button (not "playback speed", "playlist", "autoplay"...)
  const isPlayPauseControl = (el) => {
    // Its label when it has one ("Play"), else id / class ("jw-icon-playback", "vjs-play-control")
    const label = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
    const text = label || describe(el);
    if (/^(play|pause)$/i.test(label)) return true;
    if (!/(^|[\s_-])(play|pause)($|[\s_-]|back|button|btn|control)/i.test(text)) return false;
    if (/playback/i.test(text) && !/icon-playback|playback-?(button|btn|toggle)/i.test(text)) return false;
    if (/speed|rate|list|auto|next|prev|forward|rewind|setting/i.test(text)) return false;
    const r = el.getBoundingClientRect();
    return r.width <= 160 && r.height <= 160; // the small bar button, not a big overlay
  };

  // After pressing a control: if it opened a menu (CC, quality, settings), highlight the active
  // option inside it; if the menu closed (option picked), go back to the button that opened it
  const followPopup = (pressed, before, onNothing) => {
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
        if (!best && isMenu) {
          // No selected option: start at the top of the menu
          best = fresh.slice().sort((a, b) => {
            const ra = rectOf(a);
            const rb = rectOf(b);
            return Math.abs(ra.top - rb.top) > 6 ? ra.top - rb.top : ra.left - rb.left;
          })[0];
        }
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
        if (!isMenu) {
          // The pressed control was swapped (play -> pause): follow it. Anything else that showed
          // up (the control bar fading in after Play) is not where the user was: back to video mode
          const swapped = menuStack.length ? best : inSameSpot(pr, fresh);
          if (swapped) highlight(swapped);
          else clearHighlight();
          return true;
        }
        highlight(best);
        return true;
      }
      if (!pressed.isConnected || !isShown(pressed)) {
        // The pressed control is gone (an option in a menu that has now closed, or the big Play
        // button once the video started)
        const trigger = pruneMenus(after);
        if (trigger && trigger.isConnected && isShown(trigger)) highlight(trigger);
        else {
          const next = menuStack.length ? menuScope(menuStack[menuStack.length - 1], after)[0] : null;
          if (next) highlight(next);
          else clearHighlight();
        }
        return true;
      }
      return false;
    };
    watchFor(check, 1000, onNothing);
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
  const showOsd = (text) => {
    if (!document.body) return;
    if (!osdEl) {
      osdEl = document.createElement('div');
      osdEl.setAttribute('aria-hidden', 'true');
      osdEl.style.cssText =
        'position:fixed;top:24px;right:24px;z-index:2147483647;padding:10px 16px;border-radius:10px;' +
        'background:rgba(0,0,0,.75);color:#fff;font:600 18px/1.2 system-ui,sans-serif;pointer-events:none;';
    }
    if (!osdEl.isConnected) document.body.appendChild(osdEl);
    osdEl.textContent = text;
    osdEl.style.display = 'block';
    clearTimeout(osdTimer);
    osdTimer = setTimeout(() => {
      if (osdEl) osdEl.style.display = 'none';
    }, 1800);
  };
  const showVolume = (v) => showOsd(v.muted || v.volume === 0 ? 'Muted' : `Volume ${Math.round(v.volume * 100)}%`);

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

  // ---------- ads ----------
  // Frames sitting on top of the video (ad layers). The player's own frame is never one.
  const adFrames = () => {
    const v = bigVideo();
    const player = v ? null : playerChildFrame();
    const base = v || player;
    if (!base) return [];
    const b = base.getBoundingClientRect();
    const out = [];
    for (const f of document.querySelectorAll('iframe')) {
      if (f === player) continue;
      const r = f.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) continue;
      const ix = Math.max(0, Math.min(r.right, b.right) - Math.max(r.left, b.left));
      const iy = Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top));
      if (ix * iy < r.width * r.height * 0.5) continue;
      if (!isShown(f)) continue;
      if (document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== f) continue;
      out.push(f);
    }
    return out;
  };
  const freshCloseButtons = () => closeButtons().filter((el) => !triedAds.has(adKey(el)));

  const checkAds = (force) => {
    const now = freshCloseButtons().length > 0 || adFrames().length > 0;
    if (now === adShowing && !(now && force)) return;
    adShowing = now;
    lastUi = ''; // tell the page again, it may have assumed Back already handled it
    reportUi();
  };

  // Back with an ad showing: press its X once; an ad frame over the video is hidden instead
  const closeAd = () => {
    const btn = freshCloseButtons()[0];
    if (btn) {
      triedAds.add(adKey(btn));
      press(btn);
    } else {
      const frames = adFrames();
      if (!frames.length) return false;
      for (const fr of frames) fr.style.setProperty('display', 'none', 'important');
    }
    setTimeout(() => {
      if (current && (!current.isConnected || !isShown(current))) rehome();
      checkAds(false);
    }, 450);
    return true;
  };

  // Commands for frames inside this one (the player, or an ad layer with its own X)
  const postToChildren = (data) => {
    for (const fr of document.querySelectorAll('iframe')) {
      const r = fr.getBoundingClientRect();
      if (r.width < 40 || r.height < 40 || !fr.contentWindow) continue;
      try {
        fr.contentWindow.postMessage(data, '*');
      } catch (e) {}
    }
  };

  setInterval(() => {
    checkAds(true);
    // While a control is highlighted, repeat it to the page: it may have assumed a Back press
    // already cleared it, and would then leave the player instead of clearing the highlight
    if (current || menuStack.length) {
      lastUi = '';
      reportUi();
    }
  }, 1500);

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
      if (menuStack.length) goBack();
      else if (closeAd()) {
        // an ad was closed
      } else if (cmd.action === 'back' && current) goBack();
      else postToChildren(cmd);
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
        // Seek bar: OK switches seeking on / off (pressing it would jump to the bar's middle)
        if (isSlider(current) && isSeekSlider(current)) {
          seekAdjust = !seekAdjust;
          showOsd(seekAdjust ? '◀ ▶ seek · OK when done' : 'Seeking off');
          return true;
        }
        const pressed = current;
        const before = new Set(candidates());
        press(pressed);
        followPopup(pressed, before, () => {
          // A menu button whose first press only woke the player's controls: press once more
          if (!pressed.isConnected || !isShown(pressed) || current !== pressed) return;
          if (!isMenuTrigger(pressed) || pressed.getAttribute('aria-expanded') === 'true') return;
          const again = new Set(candidates());
          press(pressed);
          followPopup(pressed, again);
        });
        return true;
      }
      // Volume slider highlighted: Up / Down change the volume (Left / Right keep moving).
      // A mute / volume button is an ordinary button: Up from it leaves, as from any other.
      if ((name === 'up' || name === 'down') && isSlider(current) && !isSeekSlider(current)) {
        stepVideoVolume(v, name === 'up' ? 1 : -1);
        return true;
      }
      // Seek bar highlighted: Left / Right skip while seeking (after OK), else move to the buttons
      if (isSlider(current) && isSeekSlider(current)) {
        if (name === 'left' || name === 'right') {
          if (seekAdjust) {
            if (v && hasMedia(v)) seekKey(v, name === 'left' ? -1 : 1, repeat);
            return true;
          }
          const next = rowEnd(current, name, candidates());
          if (next) highlight(next);
          return true;
        }
        seekAdjust = false; // Up / Down: stop seeking and move on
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
      // An ad's X first, so it can be closed straight away
      let next = freshCloseButtons()[0] || null;
      if (!next) {
        // Always start on the same control, the play / pause button, so the first press is
        // predictable; else the nearest button (not the long seek bar, one more press away)
        const list = candidates();
        const buttons = list.filter((el) => !(isSlider(el) && isSeekSlider(el)));
        next =
          buttons.find(isPlayPauseControl) ||
          findNext(centreRect(), name, buttons) ||
          findNext(centreRect(), name, list);
      }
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

// ---------- ad cleanup ----------
// The app cancels requests to ad sites (AdBlocker.kt); this hides what they leave on screen inside
// the players' frames: empty ad frames, banners and pictures from ad sites, links to ad sites, and
// invisible full-screen links laid over the video to catch the first click. The video, the
// player's own controls and anything from the player's own site are never touched.
(() => {
  if (window.__marqueeAdCleanup || window === window.top) return;
  window.__marqueeAdCleanup = 1;
  const bridge = window.MarqueeNative;
  if (!bridge || typeof bridge.isAdHost !== 'function') return; // older app: network blocking only

  const verdicts = new Map();
  const hostOf = (raw) => {
    if (!raw || typeof raw !== 'string') return '';
    try {
      const u = new URL(raw, location.href);
      return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : '';
    } catch (e) {
      return '';
    }
  };
  const isAdHost = (host) => {
    if (!host || host === location.hostname) return false;
    if (!verdicts.has(host)) {
      let v = false;
      try {
        v = Boolean(bridge.isAdHost(host));
      } catch (e) {}
      verdicts.set(host, v);
    }
    return verdicts.get(host);
  };
  const hasVideo = (el) => el.tagName === 'VIDEO' || Boolean(el.querySelector && el.querySelector('video'));
  const hide = (el) => {
    if (el.hasAttribute('data-mq-ad') || hasVideo(el)) return;
    el.setAttribute('data-mq-ad', '1');
    el.style.setProperty('display', 'none', 'important');
  };
  const coversScreen = (el) => {
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    return w * h >= vw * vh * 0.6;
  };
  const looksEmpty = (el) => {
    if ((el.textContent || '').trim().length > 0) return false;
    return !el.querySelector('img,svg,canvas,picture,button,input');
  };

  const sweep = () => {
    if (!document.body) return;
    // Frames, pictures and embeds from ad sites
    for (const el of document.querySelectorAll('iframe[src],img[src],embed[src],object[data]')) {
      if (el.hasAttribute('data-mq-ad')) continue;
      if (isAdHost(hostOf(el.getAttribute('src') || el.getAttribute('data')))) {
        const link = el.parentElement && el.parentElement.closest('a[href]');
        hide(link && !hasVideo(link) ? link : el);
      }
    }
    for (const a of document.querySelectorAll('a[href]')) {
      if (a.hasAttribute('data-mq-ad') || a.hasAttribute('data-mq-pass')) continue;
      const host = hostOf(a.getAttribute('href'));
      if (!host || host === location.hostname) continue;
      // Links to ad sites (banners, "you won" boxes)
      if (isAdHost(host)) {
        hide(a);
        continue;
      }
      // An invisible link over most of the screen, leading to another site: a first-click trap
      if (!hasVideo(a) && looksEmpty(a) && coversScreen(a)) {
        a.setAttribute('data-mq-pass', '1');
        a.style.setProperty('pointer-events', 'none', 'important');
      }
    }
  };

  let queued = false;
  const queue = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      try {
        sweep();
      } catch (e) {}
    }, 250);
  };
  const start = () => {
    queue();
    try {
      new MutationObserver(queue).observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src', 'href', 'data'],
      });
    } catch (e) {}
    setInterval(queue, 2000);
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
