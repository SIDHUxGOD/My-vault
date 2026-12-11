(() => {
  const $ = selector => document.querySelector(selector);
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const overlays = [...document.querySelectorAll('[aria-modal="true"]')];
  const animations = new WeakMap();
  const returnFocus = new WeakMap();

  function syncOverlays() {
    const top = overlays.filter(overlay => !overlay.hidden).at(-1);
    $("main").inert = Boolean(top);
    $("#selbar").inert = Boolean(top);
    document.body.classList.toggle("overlay-open", Boolean(top));
    for (const overlay of overlays) {
      overlay.inert = Boolean(top && top !== overlay);
      document.querySelector(`[aria-controls="${overlay.id}"]`)
        ?.setAttribute("aria-expanded", String(!overlay.hidden));
    }
  }

  function cancelAnimation(el) {
    for (const animation of animations.get(el) || []) animation.cancel();
    animations.delete(el);
  }

  function animateOverlay(el, opening) {
    if (reducedMotion.matches || !el.animate) return [];
    const sheet = el.querySelector(".sheet");
    const offset = sheet?.style.transform || "none";
    const ease = "cubic-bezier(.22,1,.36,1)";
    const duration = opening ? 280 : 190;
    const layers = [el.animate({ opacity: opening ? [0, 1] : [1, 0] }, duration)];
    if (sheet) {
      layers.push(sheet.animate({
        transform: opening ? ["translateY(100%)", "none"] : [offset, "translateY(100%)"]
      }, { duration, easing: ease, fill: "forwards" }));
    }
    animations.set(el, layers);
    return layers;
  }

  function show(el) {
    const wasHidden = el.hidden;
    const focused = document.activeElement;
    cancelAnimation(el);
    el.hidden = false;
    if (!overlays.includes(el)) return;
    syncOverlays();
    if (wasHidden) {
      returnFocus.set(el, focused);
      animateOverlay(el, true);
      el.querySelector("button, input")?.focus({ preventScroll: true });
    }
  }

  function hide(el, onClose, immediate = false) {
    if (el.hidden) return;
    cancelAnimation(el);
    const finish = () => {
      const restore = el.contains(document.activeElement);
      el.hidden = true;
      const sheet = el.querySelector(".sheet");
      if (sheet) sheet.style.transform = "";
      if (overlays.includes(el)) syncOverlays();
      if (restore) returnFocus.get(el)?.focus({ preventScroll: true });
      onClose?.();
    };
    const layers = !immediate && overlays.includes(el) ? animateOverlay(el, false) : [];
    if (!layers.length) return finish();
    Promise.all(layers.map(animation => animation.finished)).then(() => {
      cancelAnimation(el);
      finish();
    }).catch(() => {});
  }

  const patterns = { tap: 8, success: [18, 48, 22], pause: [18, 45, 18], error: [35, 55, 35] };
  const haptics = $("#haptics");
  haptics.checked = localStorage.getItem("v_haptics") !== "0";
  haptics.disabled = typeof navigator.vibrate !== "function";
  haptics.onchange = () => localStorage.setItem("v_haptics", haptics.checked ? "1" : "0");
  function vibrate(kind = "tap") {
    if (haptics.checked && !haptics.disabled && !document.hidden) {
      navigator.vibrate(patterns[kind]);
    }
  }

  const notificationToggle = $("#notifications");
  const notificationStatus = $("#notifyStatus");
  const notificationsSupported = "Notification" in window && "serviceWorker" in navigator;
  function updateNotificationSettings() {
    const permission = notificationsSupported ? Notification.permission : "unavailable";
    notificationToggle.disabled = permission === "unavailable";
    notificationToggle.checked = permission === "granted" && localStorage.getItem("v_notifications") === "1";
    notificationStatus.textContent = {
      unavailable: "Device alerts are unavailable here. Transfer updates appear in the app.",
      denied: "Allow notifications in this site's browser permissions, then try again.",
      default: "Enable device alerts for completed, failed, and paused transfers.",
      granted: notificationToggle.checked ? "Device alerts are on." : "Device alerts are off."
    }[permission];
  }

  updateNotificationSettings();
  addEventListener("focus", updateNotificationSettings);
  notificationToggle.onchange = async () => {
    if (!notificationToggle.checked) {
      localStorage.setItem("v_notifications", "0");
    } else {
      const permission = await Notification.requestPermission().catch(() => "denied");
      localStorage.setItem("v_notifications", permission === "granted" ? "1" : "0");
    }
    updateNotificationSettings();
  };

  let toastTimer;
  function transferNotice(title, detail, kind, tag) {
    const toast = $("#toast");
    toast.textContent = detail ? `${title}\n${detail}` : title;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.textContent = ""; }, 5000);
    vibrate(kind);
    if (!notificationToggle.checked || Notification.permission !== "granted") return;
    const silent = !document.hidden || !haptics.checked;
    navigator.serviceWorker.getRegistration().then(registration => registration?.showNotification(title, {
      icon: "icon-192.png",
      tag,
      silent,
      ...(!silent && { vibrate: patterns[kind] }),
      data: { transfers: true }
    })).catch(() => {
      notificationStatus.textContent = "Couldn't show a device alert. Transfer updates are available in the app.";
    });
  }

  window.UI = {
    show, hide, vibrate, transferNotice
  };

  const closeControls = { addFile: "#addClose", settings: "#setClose", libraryPanel: "#libraryClose", viewer: "#vClose" };
  for (const overlay of [$("#addFile"), $("#settings"), $("#libraryPanel")]) {
    const close = () => $(closeControls[overlay.id]).click();
    overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
    const sheet = overlay.querySelector(".sheet");
    const handle = overlay.querySelector(".sheet-head");
    let drag;
    handle.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest("button")) return;
      cancelAnimation(overlay);
      drag = { id: event.pointerId, start: event.clientY, time: performance.now(), distance: 0 };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      drag.distance = Math.max(0, event.clientY - drag.start);
      if (!reducedMotion.matches) sheet.style.transform = `translateY(${drag.distance}px)`;
    });
    const endDrag = event => {
      if (drag?.id !== event.pointerId) return;
      const { distance, time } = drag;
      drag = null;
      const quickSwipe = distance > 35 && distance / Math.max(1, performance.now() - time) > .45;
      if (event.type === "pointerup" && (distance > 90 || quickSwipe)) close();
      else {
        const offset = sheet.style.transform;
        sheet.style.transform = "";
        if (offset) sheet.animate({ transform: [offset, "none"] }, { duration: 180, easing: "ease-out" });
      }
    };
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);
    handle.addEventListener("lostpointercapture", endDrag);
  }

  document.addEventListener("keydown", event => {
    const top = overlays.filter(overlay => !overlay.hidden).at(-1);
    if (!top) return;
    if (event.key === "Escape" && closeControls[top.id]) {
      event.preventDefault();
      $(closeControls[top.id]).click();
    }
    if (event.key !== "Tab") return;
    const focusable = [...top.querySelectorAll("button, input, select, summary, [tabindex]")]
      .filter(el => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  });

  document.addEventListener("click", event => {
    if (event.isTrusted && event.target.closest("button, .card, .sw")) vibrate();
  }, { capture: true });

  $("#addOpen").onclick = () => {
    show($("#addFile"));
    $("#browseFiles").focus({ preventScroll: true });
  };
  $("#addClose").onclick = () => hide($("#addFile"));
  $("#browseFiles").onclick = () => {
    $("#pick").click();
    hide($("#addFile"));
  };
  $("#addFolder").onclick = () => {
    hide($("#addFile"));
    $("#newDir").click();
  };

  const segment = $(".seg");
  const indicator = document.createElement("i");
  indicator.id = "segInd";
  segment.prepend(indicator);
  function placeIndicator() {
    const active = segment.querySelector(".chip.on");
    if (!active?.offsetWidth) return;
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.transform = `translateX(${active.offsetLeft}px)`;
    for (const chip of segment.querySelectorAll(".chip")) {
      chip.setAttribute("aria-pressed", String(chip === active));
    }
  }
  new MutationObserver(placeIndicator).observe(segment, { attributes: true, subtree: true, attributeFilter: ["class"] });
  new ResizeObserver(placeIndicator).observe(segment);
  document.fonts?.ready.then(placeIndicator);
  const header = $("header");
  addEventListener("scroll", () => header.classList.toggle("stuck", scrollY > 6), { passive: true });

  navigator.serviceWorker?.addEventListener("message", event => {
    if (event.data?.t === "show-transfers") {
      const tasks = $("#tasks");
      if (!tasks.hidden) tasks.scrollIntoView({ behavior: reducedMotion.matches ? "instant" : "smooth", block: "center" });
    }
  });

  let installPrompt;
  if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) {
    document.body.classList.add("is-app");
  }
  addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    installPrompt = event;
    document.body.classList.add("can-install");
  });
  addEventListener("appinstalled", () => {
    installPrompt = null;
    document.body.classList.remove("can-install");
  });
  $("#install").onclick = async () => {
    if (!installPrompt) {
      alert("Open your browser menu and choose Install app or Add to Home screen.");
      return;
    }
    try {
      await installPrompt.prompt();
    } catch {
      alert("Open your browser menu and choose Install app or Add to Home screen.");
    } finally {
      installPrompt = null;
      document.body.classList.remove("can-install");
    }
  };
})();
