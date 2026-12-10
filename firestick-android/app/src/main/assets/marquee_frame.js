// Marquee remote bridge. The Android app injects this into EVERY frame (including cross-origin
// provider players, at any nesting depth) at document start, so the TV remote works the same in
// every player:
//
//   VIDEO MODE (default, nothing highlighted)
//     OK / Play-Pause      play / pause
//     Left / Right         skip 10s (hold: 30s steps)
//     Down / Up            show the player's controls and enter CONTROLS MODE
//   CONTROLS MODE (a player control is highlighted with a white + red focus ring)
//     arrows               move focus between controls (clamped on Left/Right/Down edges)
//     Up at top row        return to VIDEO MODE (when no settings menu is open)
//     OK                   press control; popups/submenus push onto menuStack, highlighting
//                          the currently active option and restoring focus to the trigger on close
//     Volume control       Up/Down (or Left/Right on a horizontal volume slider) adjusts volume
//     Seek bar             Left/Right skips 10s (hold: 30s steps)
//   Back is intercepted when an in-player popup menu is open (closes the menu and restores
//   focus to its trigger button); otherwise Back opens Marquee's player side menu.
//
//   Marquee page -> player:  postMessage({ __mq: 'cmd', action: 'toggle'|'play'|'pause'|'seek'|'seek-to'|'mute'|'volume'|'close-menu', value })
//   player -> Marquee page:  postMessage({ __mq: 'state', paused, muted, volume, currentTime, duration })
//                            postMessage({ __mq: 'ui-state', controlsActive, menuOpen })
// Frames without the video forward keys and commands to their player child frame.
(() => {
  if (window.__marqueeBridge) return;
  window.__marqueeBridge = 2;
  if (window === window.top) return; // the Marquee page itself handles its own keys

  const MIN_VIDEO_WIDTH = 240;
  const MIN_CHILD_FRAME_HEIGHT = 135;
  const CONTROLS_IDLE_MS = 15000;
  const HL = '__mq-hl';

  let lastRepeatAt = 0;
  let current = null; // highlighted player control or null
  let controlsActive = false;
  let lastControlSig = null;
  let lastControlRect = null;
  let menuStack = []; // [{ trigger, items, sig }]
  let idleTimer = 0;
  let wakeTimer = 0;
  let rebindTimer = 0;
  let lastUiStateSig = '';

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

  const reportUiState = () => {
    const menuOpen = menuStack.length > 0;
    const sig = `${controlsActive ? 1 : 0}|${menuOpen ? 1 : 0}`;
    if (sig === lastUiStateSig) return;
    lastUiStateSig = sig;
    try {
      window.top.postMessage({ __mq: 'ui-state', controlsActive, menuOpen }, '*');
    } catch (e) {}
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

  // Players hide their controls without pointer movement; fake some over the video
  const wake = () => {
    const v = bigVideo();
    const target = v || document.body;
    if (!target) return;
    pointerAt(target, ['pointermove', 'mousemove']);
    if (v && v.parentElement) pointerAt(v.parentElement, ['pointermove', 'mousemove']);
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
    ['outline', '3px solid #ffffff'],
    ['outline-offset', '2px'],
    ['box-shadow', '0 0 0 6px rgba(229,9,20,0.92), 0 0 14px rgba(0,0,0,0.85)'],
  ];
  const markOn = (el) => {
    if (!el || el.__mqSaved) return;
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
    '.jw-icon',
    '.jw-settings-content-item',
    '.jw-settings-submenu-button',
    '.jw-settings-close',
    '.art-control',
    '.art-setting-item',
    '.art-selector-item',
    '.plyr__control',
    '.vjs-control',
    '.vjs-menu-item',
    'media-play-button',
    'media-mute-button',
    'media-volume-range',
    'media-time-range',
    'media-captions-button',
    'media-settings-button',
    'media-fullscreen-button',
    'media-menu-button',
    'media-radio',
  ].join(',');

  // Volume, settings, captions, quality, audio & fullscreen controls are often plain divs:
  // match them by label or class unless they are an inner decorative part of a real button/slider
  const EXTRA_SEL = [
    '[aria-label*="volume" i]',
    '[aria-label*="mute" i]',
    '[aria-label*="setting" i]',
    '[aria-label*="quality" i]',
    '[aria-label*="subtitle" i]',
    '[aria-label*="caption" i]',
    '[aria-label*="audio" i]',
    '[aria-label*="speed" i]',
    '[aria-label*="fullscreen" i]',
    '[title*="volume" i]',
    '[title*="mute" i]',
    '[title*="setting" i]',
    '[title*="quality" i]',
    '[title*="subtitle" i]',
    '[title*="caption" i]',
    '[title*="fullscreen" i]',
    '[class*="volume" i]',
    '[class*="mute" i]',
  ].join(',');
  const CORE_SEL = SEL;

  const isShown = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
    const up = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 10; n = up(n), i++) {
      const s = getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
      if (i === 0 && s.pointerEvents === 'none') return false;
    }
    return true;
  };

  const candidates = () => {
    const frameArea = innerWidth * innerHeight;
    const seen = new Set();
    const all = [];
    const collect = (root, depth) => {
      for (const el of root.querySelectorAll(CORE_SEL + ',' + EXTRA_SEL)) {
        if (!seen.has(el)) {
          seen.add(el);
          all.push(el);
        }
      }
      if (depth > 4) return;
      for (const host of root.querySelectorAll('*')) {
        if (host.shadowRoot) collect(host.shadowRoot, depth + 1);
      }
    };
    collect(document, 0);

    const list = [];
    for (const el of all) {
      if (el.tagName === 'VIDEO' || el.tagName === 'IFRAME') continue;
      if (el.namespaceURI === 'http://www.w3.org/2000/svg') continue;
      if (!el.matches(CORE_SEL) && el.parentElement && el.parentElement.closest(CORE_SEL)) continue;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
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

  const describe = (el) =>
    [
      el.getAttribute('aria-label'),
      el.getAttribute('title'),
      el.id,
      String(el.className && el.className.baseVal === undefined ? el.className : ''),
    ]
      .filter(Boolean)
      .join(' ');

  const sigOf = (el) => ({
    tag: el.tagName,
    role: el.getAttribute('role') || '',
    id: el.id || '',
    label: (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim(),
    cls: String(el.className && el.className.baseVal === undefined ? el.className : '').trim(),
  });

  const findBestBySig = (sig, prevRect, list) => {
    if (!list.length) return null;
    if (!sig) return list[0];
    let best = null;
    let bestScore = -Infinity;
    const px = prevRect ? (prevRect.left + prevRect.right) / 2 : innerWidth / 2;
    const py = prevRect ? (prevRect.top + prevRect.bottom) / 2 : innerHeight / 2;

    for (const el of list) {
      let score = 0;
      if (sig.id && el.id === sig.id) score += 100;
      const lbl = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
      if (sig.label && lbl === sig.label) score += 70;
      else if (sig.label && lbl && (lbl.includes(sig.label) || sig.label.includes(lbl))) score += 35;
      if (sig.role && (el.getAttribute('role') || '') === sig.role) score += 20;
      if (el.tagName === sig.tag) score += 10;
      const cls = String(el.className && el.className.baseVal === undefined ? el.className : '').trim();
      if (sig.cls && cls === sig.cls) score += 25;

      const r = rectOf(el);
      const dist = Math.hypot(r.left + r.width / 2 - px, r.top + r.height / 2 - py);
      score -= dist * 0.08;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  };

  const findNext = (from, dir, list) => {
    const fx = (from.left + from.right) / 2;
    const fy = (from.top + from.bottom) / 2;
    let best = null;
    let bestScore = Infinity;
    for (const el of list) {
      if (el === current) continue;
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

  const syncMenuStack = () => {
    while (menuStack.length > 0) {
      const top = menuStack[menuStack.length - 1];
      const liveItems = top.items.filter((el) => el.isConnected && isShown(el));
      if (liveItems.length > 0) {
        top.items = liveItems;
        break;
      }
      menuStack.pop();
    }
  };

  const activeScopeList = () => {
    syncMenuStack();
    if (menuStack.length > 0) {
      return menuStack[menuStack.length - 1].items;
    }
    return candidates();
  };

  const clearHighlight = () => {
    markOff(current);
    current = null;
    controlsActive = false;
    lastControlSig = null;
    lastControlRect = null;
    menuStack = [];
    clearTimeout(idleTimer);
    clearInterval(wakeTimer);
    clearTimeout(rebindTimer);
    reportUiState();
  };

  const touchIdle = () => {
    clearTimeout(idleTimer);
    if (menuStack.length > 0) return; // keep focus alive while navigating an open menu
    idleTimer = setTimeout(() => {
      if (menuStack.length === 0) clearHighlight();
    }, CONTROLS_IDLE_MS);
  };

  const highlight = (el) => {
    if (!el) return;
    if (current && current !== el) {
      markOff(current);
      pointerAt(current, ['pointerout', 'mouseout', 'pointerleave', 'mouseleave']);
    }
    current = el;
    controlsActive = true;
    lastControlSig = sigOf(el);
    lastControlRect = rectOf(el);
    markOn(el);
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch (e) {}
    pointerAt(el, ['pointerover', 'mouseover', 'pointerenter', 'mouseenter', 'pointermove', 'mousemove']);
    try {
      el.focus({ preventScroll: true });
    } catch (e) {}
    touchIdle();
    clearInterval(wakeTimer);
    wakeTimer = setInterval(() => {
      if (controlsActive) wake();
    }, 1500);
    reportUiState();
  };

  const isSlider = (el) =>
    el.getAttribute('role') === 'slider' ||
    (el.tagName === 'INPUT' && el.type === 'range') ||
    /\b(slider|range|seekbar|volume-?bar)\b/i.test(String(el.className || ''));

  const isSeekSlider = (el) => {
    const text = ((el.getAttribute('aria-label') || '') + ' ' + (el.className || '')).toLowerCase();
    if (/seek|progress|time|scrub|position/.test(text)) return true;
    return el.getBoundingClientRect().width > innerWidth * 0.38;
  };

  const isVolumeControl = (el) => {
    if (isSlider(el) && !isSeekSlider(el)) return true;
    const up = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 4; n = up(n), i++) {
      const desc = describe(n);
      if (/audio-?track|language|dub/i.test(desc)) return false;
      if (/volume|mute|sound|audio-?level/i.test(desc)) return true;
    }
    return false;
  };

  const isSelectedOption = (el) => {
    if (
      el.getAttribute('aria-checked') === 'true' ||
      el.getAttribute('aria-selected') === 'true' ||
      el.getAttribute('aria-pressed') === 'true'
    ) {
      return true;
    }
    if (el.matches && el.matches('input:checked')) return true;
    if (el.querySelector && el.querySelector('input:checked')) return true;
    const cls = String(el.className && el.className.baseVal === undefined ? el.className : '');
    if (/\b(active|selected|checked|current|jw-active-option|art-current)\b/i.test(cls)) return true;
    return false;
  };

  const pickActiveOption = (items) => {
    for (const el of items) {
      if (isSelectedOption(el)) return el;
    }
    return null;
  };

  const filterMenuItems = (fresh) => {
    const menuRoleSel =
      '[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=radio],[role=checkbox],[role=switch],.jw-settings-content-item,.jw-settings-submenu-button,.art-setting-item,.art-selector-item,.vjs-menu-item';
    const menuContainerSel =
      '[role=menu],[role=listbox],[class*="menu" i],[class*="setting" i],[class*="popup" i],[class*="panel" i],[class*="selector" i],[class*="popover" i]';
    const preferred = fresh.filter(
      (el) => (el.matches && el.matches(menuRoleSel)) || Boolean(el.closest && el.closest(menuContainerSel))
    );
    return preferred.length > 0 ? preferred : fresh;
  };

  const restoreTriggerFocus = (trigger, triggerSig, triggerRect) => {
    wake();
    const list = candidates();
    if (trigger && trigger.isConnected && isShown(trigger)) {
      highlight(trigger);
      return;
    }
    const matched = findBestBySig(triggerSig, triggerRect, list);
    if (matched) {
      highlight(matched);
      return;
    }
    if (list.length > 0) {
      const next = findNext(centreRect(), 'down', list) || list[0];
      highlight(next);
      return;
    }
    clearHighlight();
  };

  const closeActiveMenu = () => {
    syncMenuStack();
    if (!menuStack.length) {
      reportUiState();
      return false;
    }
    const frame = menuStack.pop();
    const { trigger, sig: triggerSig, rect: triggerRect, items } = frame;

    const backBtn = items.find(
      (el) =>
        el.isConnected &&
        isShown(el) &&
        /\b(back|close|return)\b|jw-settings-close|art-setting-header/i.test(
          describe(el) + ' ' + (el.textContent || '')
        )
    );

    if (backBtn) {
      press(backBtn);
    } else if (trigger && trigger.isConnected && isShown(trigger) && menuStack.length === 0) {
      press(trigger);
    } else {
      const target = (current && current.isConnected ? current : null) || document.activeElement || document.body;
      if (target) {
        try {
          target.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true })
          );
          target.dispatchEvent(
            new KeyboardEvent('keyup', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true })
          );
        } catch (e) {}
      }
      if (trigger && trigger.isConnected && isShown(trigger)) {
        setTimeout(() => {
          const stillOpen = items.some((el) => el.isConnected && isShown(el));
          if (stillOpen && trigger.isConnected && isShown(trigger)) {
            press(trigger);
          }
        }, 90);
      }
    }

    setTimeout(() => {
      syncMenuStack();
      if (menuStack.length > 0) {
        const parentItems = menuStack[menuStack.length - 1].items;
        const parentMatch =
          (trigger && trigger.isConnected && isShown(trigger) && parentItems.includes(trigger) && trigger) ||
          findBestBySig(triggerSig, triggerRect, parentItems) ||
          pickActiveOption(parentItems) ||
          parentItems[0];
        if (parentMatch) {
          highlight(parentMatch);
          reportUiState();
          return;
        }
      }
      restoreTriggerFocus(trigger, triggerSig, triggerRect);
      reportUiState();
    }, 220);

    reportUiState();
    return true;
  };

  // Follow popup/submenu openings and restorations after pressing a control with OK
  const followPopup = (pressed, pressedSig, pressedRect, before, prevDepth) => {
    const check = (attempt) => {
      const after = candidates();
      const fresh = after.filter((el) => !before.has(el));
      if (fresh.length) {
        const scopedFresh = filterMenuItems(fresh);
        menuStack.push({
          trigger: pressed,
          sig: pressedSig,
          rect: pressedRect,
          items: scopedFresh,
        });
        const activeOpt = pickActiveOption(scopedFresh);
        highlight(activeOpt || scopedFresh[0]);
        reportUiState();
        return;
      }

      // Did pressing an item close a menu that was previously open?
      syncMenuStack();
      if (prevDepth > 0 && menuStack.length < prevDepth) {
        if (menuStack.length > 0) {
          const parentItems = menuStack[menuStack.length - 1].items;
          const backToTrigger =
            prevTopTrigger &&
            prevTopTrigger.trigger &&
            prevTopTrigger.trigger.isConnected &&
            isShown(prevTopTrigger.trigger) &&
            parentItems.includes(prevTopTrigger.trigger)
              ? prevTopTrigger.trigger
              : prevTopTrigger
                ? findBestBySig(prevTopTrigger.sig, prevTopTrigger.rect, parentItems)
                : null;
          const next = backToTrigger || pickActiveOption(parentItems) || parentItems[0];
          if (next) highlight(next);
        } else {
          // Restore focus back to the trigger control that opened the top-level menu
          const rootTrigger = lastRootTrigger;
          if (rootTrigger) {
            restoreTriggerFocus(rootTrigger.trigger, rootTrigger.sig, rootTrigger.rect);
          } else {
            restoreTriggerFocus(pressed, pressedSig, pressedRect);
          }
        }
        reportUiState();
        return;
      }

      if (attempt === 0) {
        setTimeout(() => check(1), 240);
        return;
      }

      if (current && (!current.isConnected || !isShown(current))) {
        restoreTriggerFocus(pressed, pressedSig, pressedRect);
      }
      reportUiState();
    };

    const lastRootTrigger = menuStack.length > 0 ? { ...menuStack[0] } : null;
    const prevTopTrigger = menuStack.length > 0 ? { ...menuStack[menuStack.length - 1] } : null;
    setTimeout(() => check(0), 260);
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

  const syncVolumeSliderInputs = (level) => {
    for (const el of candidates()) {
      if (el.tagName === 'INPUT' && el.type === 'range' && isVolumeControl(el)) {
        const min = parseFloat(el.min || '0') || 0;
        const max = parseFloat(el.max || '1') || 1;
        const scaled = min + (max - min) * level;
        try {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
          if (setter) setter.call(el, String(scaled));
          else el.value = String(scaled);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (e) {}
      }
    }
  };

  const stepVideoVolume = (v, sign) => {
    if (!v) return false;
    const base = v.muted && sign > 0 ? 0 : Number.isFinite(v.volume) ? v.volume : 1;
    const next = Math.max(0, Math.min(1, Math.round((base + 0.1 * sign) * 10) / 10));
    v.muted = next === 0;
    v.volume = next;
    syncVolumeSliderInputs(v.muted ? 0 : v.volume);
    showVolume(v);
    report();
    return true;
  };

  // ---------- commands from the Marquee page ----------
  let pendingSeekTo = null;
  let pendingSeekToAt = 0;

  const applyPendingSeekTo = (v) => {
    if (pendingSeekTo === null) return false;
    if (Date.now() - pendingSeekToAt > 20000) {
      pendingSeekTo = null;
      return false;
    }
    if (!v || !hasMedia(v) || !Number.isFinite(v.duration) || v.duration <= 0) return false;
    const max = Math.max(0, v.duration - 1);
    const target = Math.max(0, Math.min(max, pendingSeekTo));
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
    if (cmd.action === 'close-menu') {
      if (closeActiveMenu()) return;
      postToChild(cmd);
      return;
    }

    if (cmd.action === 'seek-to') {
      if (typeof cmd.value === 'number' && Number.isFinite(cmd.value)) {
        pendingSeekTo = Math.max(0, cmd.value);
        pendingSeekToAt = Date.now();
        const targetVideo = bigVideo();
        applyPendingSeekTo(targetVideo);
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
          const level = Math.max(0, Math.min(1, cmd.value));
          v.volume = level;
          v.muted = level === 0;
          syncVolumeSliderInputs(v.muted ? 0 : v.volume);
          showVolume(v);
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
    if (k === 'Enter' || k === 'NumpadEnter' || k === 'Select' || k === 'DPAD_CENTER' || c === 13 || c === 23 || c === 66)
      return 'ok';
    if (k === 'ArrowLeft' || k === 'Left' || k === 'DPAD_LEFT' || c === 37 || c === 21) return 'left';
    if (k === 'ArrowRight' || k === 'Right' || k === 'DPAD_RIGHT' || c === 39 || c === 22) return 'right';
    if (k === 'ArrowUp' || k === 'Up' || k === 'DPAD_UP' || c === 38 || c === 19) return 'up';
    if (k === 'ArrowDown' || k === 'Down' || k === 'DPAD_DOWN' || c === 40 || c === 20) return 'down';
    return null;
  };

  const seekKey = (v, sign, repeat) => {
    const now = Date.now();
    if (repeat && now - lastRepeatAt < 160) return;
    lastRepeatAt = now;
    seek(v, (repeat ? 30 : 10) * sign);
    report();
  };

  const rebindIfControlsFaded = () => {
    if (!controlsActive) return null;
    wake();
    const list = activeScopeList();
    if (list.length > 0) {
      const matched = findBestBySig(lastControlSig, lastControlRect, list);
      if (matched) {
        highlight(matched);
        return matched;
      }
    }
    return null;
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
    if (controlsActive && (!current || !current.isConnected || !isShown(current))) {
      wake();
      const rebound = rebindIfControlsFaded();
      if (!rebound) {
        // Controls are momentarily fading in or re-rendering; hold Controls Mode briefly instead
        // of unexpectedly seeking or dropping focus back to Video Mode.
        clearTimeout(rebindTimer);
        rebindTimer = setTimeout(() => {
          const retry = rebindIfControlsFaded();
          if (!retry && menuStack.length === 0 && !candidates().length) {
            clearHighlight();
          }
        }, 220);
        return true;
      }
    }

    if (controlsActive && current) {
      touchIdle();
      wake();
      if (name === 'ok') {
        if (repeat) return true;
        syncMenuStack();
        const prevDepth = menuStack.length;
        const pressed = current;
        const pressedSig = sigOf(pressed);
        const pressedRect = rectOf(pressed);
        const before = new Set(candidates());
        press(pressed);
        followPopup(pressed, pressedSig, pressedRect, before, prevDepth);
        return true;
      }

      const scope = activeScopeList();
      const inMenu = menuStack.length > 0;

      if (!inMenu && isVolumeControl(current) && (name === 'up' || name === 'down')) {
        stepVideoVolume(v, name === 'up' ? 1 : -1);
        return true;
      }

      // Seek bar highlighted: Left / Right skip
      if (!inMenu && (name === 'left' || name === 'right') && isSlider(current) && isSeekSlider(current)) {
        if (v && hasMedia(v)) seekKey(v, name === 'left' ? -1 : 1, repeat);
        return true;
      }

      const next = findNext(rectOf(current), name, scope);
      if (next) {
        highlight(next);
        return true;
      }

      // Inside an open settings submenu: Left with no left-column sibling pops nested submenu
      if (inMenu && name === 'left' && menuStack.length > 1) {
        closeActiveMenu();
        return true;
      }

      // Unselection: Up past the top control bar exits Controls Mode cleanly back to Video Mode;
      // Left/Right/Down clamp on the edge so users never accidentally seek or toggle playback.
      if (!inMenu && name === 'up') {
        clearHighlight();
      }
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
    // up / down: show the controls, then highlight the nearest control
    controlsActive = true;
    wake();
    reportUiState();
    setTimeout(() => {
      const list = candidates();
      const next = findNext(centreRect(), name, list) || list[0];
      if (next) highlight(next);
      else clearHighlight();
    }, 260);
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
        // Still initializing inside a player iframe: allow OK/PlayPause to hit centre Play button
        // or navigate visible wrapper/overlay controls without letting arrows escape the iframe.
        const prePlayControls = candidates();
        if (name !== 'ok' && name !== 'playpause' && prePlayControls.length === 0) {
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
    if (pendingSeekTo !== null) {
      applyPendingSeekTo(v);
    }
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
    document.addEventListener(
      t,
      () => {
        if (pendingSeekTo !== null && (t === 'loadedmetadata' || t === 'canplay' || t === 'playing')) {
          applyPendingSeekTo(bigVideo());
        }
        report();
      },
      true
    );
  }
  setInterval(report, 1000);
})();
