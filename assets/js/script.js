/**
 * Ground Truth v8 — Z-Axis Depth Drill Engine
 *
 * One master ScrollTrigger on a 1000vh spacer drives everything:
 *   scroll progress 0-1 → camera depth position
 *                        → section visibility (fixed overlays)
 *                        → per-section GSAP timelines
 *                        → atmospheric shifts (fog, dark mode)
 *                        → depth-gauge fill
 */
;(function () {
  'use strict';

  /* ─── Feature Detection ─── */
  var rmQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var prefersRM = rmQuery.matches;
  try { rmQuery.addEventListener('change', function (e) { prefersRM = e.matches; }); } catch (e) { /* Safari < 14 */ }
  /* The head determines eligibility. Only activate the fixed layout after
     checking the runtime dependencies, so static flow is always usable. */
  var isDesktop = !!window.__canDepthDrill;

  /* ─── Shortcuts ─── */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.from((r || document).querySelectorAll(s)); }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  /* Toggle aria-hidden + inert together (with legacy-attribute fallback) */
  function setInert(el, on) {
    if (on) {
      el.setAttribute('aria-hidden', 'true');
      if ('inert' in el) el.inert = true; else el.setAttribute('inert', '');
    } else {
      el.removeAttribute('aria-hidden');
      if ('inert' in el) el.inert = false; else el.removeAttribute('inert');
    }
  }

  /* ─── Section Definitions ─── */
  var SECTIONS = [
    { id: 'hero',           label: 'Surface',        depth: '0m',    start: 0.00, end: 0.10, dark: false, atmosphereDark: false, seg: null,         motion: 'surface-lock' },
    { id: 'perception',     label: 'Searchlight',     depth: '1200m', start: 0.10, end: 0.22, dark: false, atmosphereDark: false, seg: 'perception', motion: 'surface-penetration' },
    { id: 'training',       label: 'Neural Canvas',       depth: '2400m', start: 0.22, end: 0.35, dark: true,  atmosphereDark: true,  seg: 'training',   motion: 'stratum-fracture' },
    { id: 'infrastructure', label: 'PixelQueue', depth: '3600m', start: 0.35, end: 0.48, dark: false, atmosphereDark: false, seg: 'infra',      motion: 'core-extraction' },
    { id: 'interface',      label: 'PyGOG CLI',      depth: '4800m', start: 0.48, end: 0.60, dark: true,  atmosphereDark: true,  seg: 'interface',  motion: 'tectonic-shift' },
    { id: 'journey',        label: 'Journey',        depth: '6000m', start: 0.60, end: 0.72, dark: false, atmosphereDark: false, seg: null,         motion: 'borehole-descent' },
    { id: 'skills',         label: 'Capabilities',   depth: '7200m', start: 0.72, end: 0.83, dark: false, atmosphereDark: false, seg: null,         motion: 'mineral-bloom' },
    { id: 'proof',          label: 'Proof',          depth: '8400m', start: 0.83, end: 0.93, dark: false, atmosphereDark: false, seg: null,         motion: 'verification-pulse' },
    { id: 'contact',        label: 'Contact',   depth: '9000m', start: 0.93, end: 1.00, dark: false, atmosphereDark: true,  seg: null,         motion: 'core-breach' },
  ];

  var sectionById = {};
  SECTIONS.forEach(function (sec, idx) {
    sec.index = idx;
    sectionById[sec.id] = sec;
  });

  /* ─── Stratum asset prefetch ───
     Every .stratum sits inset:0 inside a position:fixed container once
     can-depth-drill is active, so all panels are permanently "in the
     viewport" by bounding box regardless of opacity/3D transform —
     loading="lazy"'s intersection heuristic never gets a meaningful
     signal here. Prefetch explicitly instead, keyed to the section
     index updateSections() already tracks. */
  var STRATUM_IMAGES = {
    perception: ['assets/img/hero-aerial-800.webp'],
    training: ['assets/img/neural-input.webp?v=2', 'assets/img/neural-output.webp?v=2'],
    contact: ['assets/img/footer-1920.webp'],
  };
  var prefetched = {};
  function prefetchStratum(id) {
    if (!id || prefetched[id]) return;
    var srcs = STRATUM_IMAGES[id];
    if (!srcs) return;
    prefetched[id] = true;
    srcs.forEach(function (src) {
      var img = new Image();
      img.decoding = 'async';
      img.src = src;
    });
  }

  var currentSection = -1;
  var lastHeroVis = true; // hero starts visible; the engine reports any change
  var announcedSectionId = null;
  var sectionTimelines = {};

  /* The gauge track stops being a styled scrollbar and becomes the core
     pulled from the hole: one gradient whose bands ARE the manifest's
     section ranges, separated by 1px hairlines, the two dark strata filled
     darker. Honest data: proportions come straight from SECTIONS — nothing
     is drawn that isn't true of the page. Shared with the mobile rod via
     window.__coreColumnGradient so both scales draw the same geology. */
  function buildCoreColumnGradient() {
    if (!SECTIONS[0].band) return null;
    var hairline = 'rgba(26, 43, 60, 0.30)';
    var stops = [];
    SECTIONS.forEach(function (sec, i) {
      var top = (sec.start * 100).toFixed(2) + '%';
      var bottom = (sec.end * 100).toFixed(2) + '%';
      stops.push(sec.band + ' ' + top, sec.band + ' ' + bottom);
      if (i < SECTIONS.length - 1) {
        stops.push(hairline + ' ' + bottom, hairline + ' calc(' + bottom + ' + 1px)');
      }
    });
    return 'linear-gradient(180deg, ' + stops.join(', ') + ')';
  }
  var isDragging = false;
  var scrollTriggerInstance = null;

  /* Normal scroll updates and direct depth-gauge interactions use different
     paths. Keep the slider's numeric and spoken values in one shared writer
     so assistive technology never receives a percentage with a stale label. */
  var lastAria = { val: -1, sec: -1 };
  function updateDepthGaugeAria(progress) {
    var track = els.depthGaugeTrack;
    if (!track) return;
    var val = Math.round(progress * 100);
    if (val === lastAria.val && currentSection === lastAria.sec) return;
    lastAria.val = val;
    lastAria.sec = currentSection;
    track.setAttribute('aria-valuenow', val);
    var sec = SECTIONS[currentSection] || SECTIONS[0];
    track.setAttribute(
      'aria-valuetext',
      sec.depth.replace('m', '') + ' metres, ' + sec.label + ', ' + (sec.index + 1) + ' of ' + SECTIONS.length
    );
  }

  /* ─── Element Cache ─── */
  var els = {};
  var sectionEls = []; /* cached section DOM nodes — avoids getElementById per tick */
  var prevHud = { fill: '' }; /* dirty-checking for depth-gauge fill */

  function serializeSection(sec) {
    return {
      id: sec.id,
      label: sec.label,
      depth: sec.depth,
      start: sec.start,
      end: sec.end,
      dark: sec.dark,
      atmosphereDark: sec.atmosphereDark,
      seg: sec.seg,
      motion: sec.motion,
      core: sec.core || null,
      band: sec.band || null,
    };
  }

  function publishSectionManifest() {
    var manifest = SECTIONS.map(serializeSection);
    window.__groundTruthSections = manifest;
    if (window.__neuralSetSections) {
      window.__neuralSetSections(manifest);
    }
  }

  function cacheElements() {
    els.depthFill = $('#depth-fill');
    els.depthMarker = $('#depth-marker');
    els.depthGaugeTrack = $('#depth-gauge-track');
    els.fogVignette = $('#fog-vignette');
    els.depthLabels = $$('.depth-gauge__label');
    els.sectionAnnouncer = $('#section-announcer');

    /* Pre-cache all section elements once */
    sectionEls = SECTIONS.map(function (sec) {
      return document.getElementById(sec.id);
    });
    els.depthLabels.forEach(function (lbl) {
      var sec = sectionById[lbl.dataset.section];
      if (!sec) {
        lbl.setAttribute('aria-hidden', 'true');
        return;
      }
      lbl.setAttribute('role', 'button');
      lbl.setAttribute('tabindex', '0');
      lbl.setAttribute('aria-label', 'Go to ' + sec.label + ', ' + sec.depth);
      lbl.dataset.label = sec.label;
      lbl.style.top = (sec.start + (sec.end - sec.start) * 0.5) * 100 + '%';
    });

    /* Discipline accents live in CSS (one source, two-layer hex/oklch like
       every other token). Read the computed values into the manifest so the
       core-sample gauge bands, mobile rod, drawer sigils and favicon all
       draw from one palette. serializedSections must be rebuilt after this
       read — it was mapped at module init, before these fields existed. */
    sectionEls.forEach(function (el, idx) {
      if (!el) return;
      var cs = getComputedStyle(el);
      SECTIONS[idx].core = cs.getPropertyValue('--strata-accent').trim() || null;
      SECTIONS[idx].band = cs.getPropertyValue('--strata-band').trim() || null;
    });
    serializedSections = SECTIONS.map(serializeSection);
    /* backgroundImage only — the CSS background-color substrate stays
       underneath, so the column reads as a paper-lit object even while the
       page behind it descends into the dark strata. */
    window.__coreColumnGradient = buildCoreColumnGradient();
    if (window.__coreColumnGradient && els.depthGaugeTrack) {
      els.depthGaugeTrack.style.backgroundImage = window.__coreColumnGradient;
    }

    /* Print field-report date. Stamped once at boot and refreshed on
       beforeprint so the PDF carries the day it was printed. */
    var printDateEl = document.getElementById('print-date');
    function stampPrintDate() {
      if (printDateEl) printDateEl.textContent = ' · ' + new Date().toISOString().slice(0, 10);
    }
    stampPrintDate();
    window.addEventListener('beforeprint', stampPrintDate);
    publishSectionManifest();
  }

  function setSectionAccessibility(activeIdx) {
    if (!isDesktop) return;
    sectionEls.forEach(function (el, idx) {
      if (!el) return;
      setInert(el, idx !== activeIdx);
    });
  }

  function announceSection(sec) {
    if (!sec || !els.sectionAnnouncer || announcedSectionId === sec.id) return;
    announcedSectionId = sec.id;
    els.sectionAnnouncer.textContent = sec.label + ', ' + sec.depth;
  }

  /* Perf: SECTIONS is static, so a section's serialized form never changes —
     but this runs on every ScrollTrigger onUpdate, and used to allocate a
     fresh object each time (which __neuralSetProgress then re-normalised into
     a second one). Serialize each section once, then hand out the same frozen
     record every tick. */
  var serializedSections = SECTIONS.map(serializeSection);
  function pushSectionToBackground(progress) {
    if (!window.__neuralSetProgress) return;
    var sec = currentSection >= 0 ? serializedSections[currentSection] : null;
    window.__neuralSetProgress(progress, sec || null);
  }

  /* Living favicon: the tab's reticle dot takes the active stratum's
     discipline color as you descend — the one site surface visible while
     the tab is backgrounded. The authored SVG is fetched once (same-origin,
     and warm in the cache from rendering the tab icon) and recolored by
     string replacement: one source of art, no duplicated SVG markup in JS.
     Lazy on first call — a visitor who never leaves the surface never pays
     the fetch. Sections without an accent (hero) restore the authored icon.
     The apple-touch-icon link is left alone (iOS ignores SVG/data URIs). */
  var faviconState = { text: null, link: null, failed: false, requested: false, pending: null };
  function applyFavicon(color) {
    faviconState.link.href = 'data:image/svg+xml,' + encodeURIComponent(faviconState.text.split('#FF5B62').join(color));
  }
  function initFaviconSwap() {
    if (faviconState.requested) return;
    faviconState.requested = true;
    faviconState.link = document.querySelector('link[rel="icon"]');
    if (location.protocol === 'file:' || !faviconState.link || !window.fetch) { faviconState.failed = true; return; }
    window.fetch('assets/img/favicon.svg').then(function (res) {
      if (!res.ok) throw new Error('favicon fetch failed');
      return res.text();
    }).then(function (text) {
      if (text.indexOf('#FF5B62') === -1) throw new Error('favicon marker color missing');
      faviconState.text = text;
      if (faviconState.pending) {
        applyFavicon(faviconState.pending);
        faviconState.pending = null;
      }
    }).catch(function () { faviconState.failed = true; });
  }
  window.__groundTruthFavicon = function (sec) {
    if (!sec) return;
    if (!sec.core) {
      /* Surface (or any accent-less section): restore the authored beacon. */
      if (faviconState.link) faviconState.link.href = 'assets/img/favicon.svg';
      return;
    }
    initFaviconSwap();
    if (faviconState.failed) return;
    if (!faviconState.text) { faviconState.pending = sec.core; return; }
    applyFavicon(sec.core);
  };

  /* ═════════════════════════════════════════════════════════ */
  /* SECTION VISIBILITY — z-axis depth transforms              */
  /* ═════════════════════════════════════════════════════════ */

  // Only one plate owns the controls. A time-bounded reveal, independent
  // of scroll, cannot freeze between two transparent scenes on a wheel stop.
  var handoff = null;
  function updateSections(progress) {
    var newSection = SECTIONS.length - 1;
    while (newSection > 0 && progress < SECTIONS[newSection].start) newSection--;
    if (newSection !== currentSection) {
      // Scroll chooses the panel, not the frame. Finish each short sequence
      // even if a trackpad stops at the boundary. Park any panel we leave.
      var outgoing = currentSection >= 0 && sectionTimelines[SECTIONS[currentSection].id];
      if (outgoing) outgoing.pause();
      var timeline = sectionTimelines[SECTIONS[newSection].id];
      if (timeline) {
        if (prefersRM || isDragging || !document.body.classList.contains('is-ready')) {
          timeline.pause().progress(1);
        } else {
          if (SECTIONS[newSection].id === 'training' && window.__groundTruthCompare) window.__groundTruthCompare(80);
          timeline.restart();
        }
      }
      var previous = sectionEls[currentSection];
      var el = sectionEls[newSection];
      if (handoff) { handoff.cancel(); handoff = null; }
      if (previous) {
        if (previous.contains(document.activeElement)) document.activeElement.blur();
        previous.classList.remove('is-active');
      }
      el.classList.add('is-active');
      if (previous && el.animate && !prefersRM && !isDragging) {
        var forward = newSection > currentSection;
        handoff = el.animate([
          { transform: forward ? 'translateZ(-95px) translateY(16px)' : 'translateZ(50px) translateY(-12px)' },
          { transform: 'translateZ(0) translateY(0)' }
        ], { duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      }
      currentSection = newSection;

      /* Perf: the hero flow-field canvas (hero-flow.js) is a fixed overlay
         whose geometry stays in the viewport even when the drill has left the
         hero, so its own IntersectionObserver can never park its loop. Tell it
         when the hero actually enters/leaves the active range. Only the depth
         engine dispatches; non-drill layouts never hear it. */
      var heroVisible = newSection === 0;
      if (heroVisible !== lastHeroVis) {
        lastHeroVis = heroVisible;
        window.dispatchEvent(new CustomEvent('groundtruth:herovis', { detail: { visible: heroVisible } }));
      }

      /* Inform listeners (e.g. the nested-scroll handoff's metric cache) that
         the active stratum changed. */
      document.dispatchEvent(new CustomEvent('stratumchange', { detail: { section: newSection } }));

      if (newSection >= 0) {
        var sec = SECTIONS[newSection];

        /* Prefetch current + next + prev section images ahead of arrival */
        prefetchStratum(sec.id);
        var nextSec = SECTIONS[newSection + 1];
        var prevSec = SECTIONS[newSection - 1];
        if (nextSec) prefetchStratum(nextSec.id);
        if (prevSec) prefetchStratum(prevSec.id);

        /* Dark mode */
        document.body.classList.toggle('is-dark', sec.dark);

        /* Fog vignette — write the gradient as a custom property so it layers
           on top of the merged grain layer instead of replacing the element's
           whole background (which would wipe the grain; see the .fog-vignette
           merge note in style.css). */
        if (els.fogVignette) {
          if (sec.dark) {
            els.fogVignette.style.setProperty('--veil-gradient', 'radial-gradient(ellipse at center, transparent 34%, rgba(18,26,38,0.38) 100%)');
          } else {
            els.fogVignette.style.setProperty('--veil-gradient', 'radial-gradient(ellipse at center, transparent 40%, rgba(240,235,224,0.5) 100%)');
          }
        }

        /* Depth gauge labels */
        els.depthLabels.forEach(function (lbl) {
          var isActiveLabel = lbl.dataset.section === sec.id;
          lbl.classList.toggle('is-active', isActiveLabel);
          if (isActiveLabel) lbl.setAttribute('aria-current', 'true');
          else lbl.removeAttribute('aria-current');
        });

        setSectionAccessibility(newSection);
        announceSection(sec);
        window.__groundTruthCurrentSection = serializeSection(sec);
        if (window.__groundTruthFavicon) window.__groundTruthFavicon(sec);

      }
    }
  }
  /* ═════════════════════════════════════════════════════════ */
  /* HUD UPDATES                                               */
  /* ═════════════════════════════════════════════════════════ */

  /* Depth-gauge track height is `60vh` (capped) — constant except on viewport
     resize, which doesn't cross the reload breakpoint. Cache it so updateHud()
     (hot scroll path) never forces a synchronous reflow reading clientHeight. */
  var depthTrackH = 0;
  function measureDepthTrack() {
    depthTrackH = els.depthGaugeTrack ? els.depthGaugeTrack.clientHeight : 0;
  }
  // Keep travel and reading position separate. A chapter starts before its
  // diagrams resolve; a deliberate jump lands on the completed composition.
  var spacerH = 0;
  // The browser keeps a pixel offset when the viewport changes height. Keep
  // the actual reading position instead (including partial scroll progress).
  var depthProgress = 0;
  var measuredHeight = 0;
  function measureSpacerHeight() {
    spacerH = scrollTriggerInstance ? scrollTriggerInstance.end - scrollTriggerInstance.start :
      Math.max(0, document.documentElement.scrollHeight - innerHeight);
  }
  function readingPoint(sec) {
    if (sec.index === 0) return 0;
    if (sec.id === 'contact') return 1;
    return sec.start + (sec.end - sec.start) * 0.56;
  }
  function syncDepth(progress) {
    depthProgress = progress;
    updateSections(progress);
    updateHud(progress);
    updateDepthGaugeAria(progress);
    pushSectionToBackground(progress);
  }
  function navigate(sec, remember, smooth) {
    var target = sectionEls[sec.index];
    if (remember && location.hash !== '#' + sec.id) history.pushState(null, '', '#' + sec.id);
    if (scrollTriggerInstance) {
      var point = readingPoint(sec);
      // A jump is a cut between two plates, not a tour of all the ones in between.
      window.scrollTo({ top: scrollTriggerInstance.start + point * spacerH, behavior: 'instant' });
      syncDepth(point);
      var inner = $('.stratum__inner', target);
      if (inner) inner.scrollTop = 0;
    } else {
      target.scrollIntoView({ block: 'start', behavior: smooth && !prefersRM ? 'smooth' : 'instant' });
    }
    if (remember || location.hash) {
      var heading = $('h1, h2', target);
      if (heading) heading.focus({ preventScroll: true });
    }
  }
  function fragment() {
    var id = location.hash.slice(1);
    return Object.prototype.hasOwnProperty.call(sectionById, id) ? sectionById[id] : null;
  }
  function initNavigation() {
    window.__groundTruthJump = function (id) {
      if (Object.prototype.hasOwnProperty.call(sectionById, id)) navigate(sectionById[id], true, true);
    };
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      var link = e.target.closest('a[href^="#"]');
      if (!link || link.target || link.hasAttribute('download')) return;
      var id = link.hash.slice(1);
      if (!Object.prototype.hasOwnProperty.call(sectionById, id)) return;
      e.preventDefault();
      navigate(sectionById[id], true, true);
    });
    window.addEventListener('hashchange', function () {
      var sec = fragment();
      if (sec || !location.hash) navigate(sec || SECTIONS[0], false, false);
    });
  }
  function updateHud(progress) {
    /* Depth gauge position — only update when pct changes */
    var pct = (progress * 100).toFixed(1);
    if (pct !== prevHud.fill) {
      var normalized = (progress || 0).toFixed(4);
      if (els.depthFill) els.depthFill.style.transform = 'scaleY(' + normalized + ')';
      if (els.depthMarker) {
        els.depthMarker.style.setProperty('--depth-offset', (depthTrackH * progress).toFixed(1) + 'px');
      }
      prevHud.fill = pct;
    }
  }

  function initInspector() {
    var dialog = $('#inspector');
    if (!dialog || !dialog.showModal) return; // SVG anchors remain functional.
    var image = $('img', dialog);
    var viewport = $('.inspector__viewport', dialog);
    var zoom = $('.inspector__zoom', dialog);
    var opener;
    function setZoom(detail) {
      dialog.classList.toggle('is-detail', detail);
      zoom.setAttribute('aria-pressed', String(detail));
      zoom.textContent = detail ? 'Fit diagram' : 'Zoom in';
      // The diagrams start with a callout at x=100, y=220, not in the
      // decorative mesh at the centre. Keep that callout in view on zoom.
      var scale = image.clientWidth / 2160;
      viewport.scrollTo(detail ? 72 * scale : 0, detail ? 96 * scale : 0);
    }
    zoom.addEventListener('click', function () { setZoom(!dialog.classList.contains('is-detail')); });
    $$('.arch-figure a').forEach(function (link) {
      link.addEventListener('click', function (e) {
        if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        opener = link;
        var section = link.closest('.stratum');
        var title = $('h2', section).textContent.trim() + ' · Architecture';
        $('#inspector-title').textContent = title;
        $('#inspector-note').textContent = $('.arch-figure figcaption', section).textContent;
        $('.inspector__file', dialog).href = link.href;
        image.alt = title;
        image.src = link.href;
        dialog.showModal();
        document.documentElement.classList.add('inspecting');
        setZoom(false);
      });
    });
    dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', function () {
      document.documentElement.classList.remove('inspecting');
      if (opener) opener.focus({preventScroll:true});
    });
    // Native touch and keyboard panning, plus click-and-drag for a mouse.
    var drag;
    viewport.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !dialog.classList.contains('is-detail')) return;
      e.preventDefault();
      drag = { x: e.clientX + viewport.scrollLeft, y: e.clientY + viewport.scrollTop };
      viewport.setPointerCapture(e.pointerId);
    });
    viewport.addEventListener('pointermove', function (e) {
      if (!drag || !viewport.hasPointerCapture(e.pointerId)) return;
      viewport.scrollTo(drag.x - e.clientX, drag.y - e.clientY);
    });
    viewport.addEventListener('lostpointercapture', function () { drag = null; });
    document.documentElement.classList.add('has-inspector');
  }

  // Once the visitor adjusts the comparison, entrance motion no longer owns it.
  function initComparison() {
    var control = $('#compare');
    if (!control) return;
    var stage = control.closest('.seam-stage');
    var manual = false;
    var lastPainted = null;
    function paint(value) {
      if (value === lastPainted) return;
      lastPainted = value;
      stage.style.setProperty('--split', value + '%');
      control.value = value;
      control.setAttribute('aria-valuetext', value + '% original, ' + (100 - value) + '% stylized');
    }
    control.addEventListener('input', function () { manual = true; paint(+control.value); });
    window.__groundTruthCompare = function (value) { if (!manual) paint(Math.round(value)); };
    paint(50);
    control.hidden = false;
  }
  // Draw the chapter mark during the handoff, then resolve the specimen.
  function addSigilDraw(tl, sectionId) {
    var sec = document.getElementById(sectionId);
    var shapes = sec ? $$('.stratum__sigil [pathLength]', sec) : [];
    if (!shapes.length) return;
    tl.fromTo(shapes,
      { strokeDashoffset: 1 },
      { strokeDashoffset: 0, duration: 0.34, ease: 'power2.out' },
      0
    );
  }

  function buildSectionTimelines() {
    // Times are seconds from entry. The copy, actions and receipt stay readable.
    SECTIONS.slice(1).forEach(function (sec) {
      var tl = gsap.timeline({paused:true});
      addSigilDraw(tl, sec.id);
      sectionTimelines[sec.id] = tl;
    });
    var t = sectionTimelines;
    t.perception.fromTo('.aerial-stage__roi', { xPercent: -65, yPercent: -60 },
      { xPercent: 0, yPercent: 0, duration: 0.68, ease: 'power2.inOut' }, 0.09)
      .fromTo('.aerial-stage__detail img', { scale: 1.1 }, { scale: 1, duration: 0.46, ease: 'power3.out' }, 0.35);
    if ($('#compare')) {
      var seam = { value: 80 };
      t.training.to(seam, { value:50, duration:0.76, ease:'power2.inOut', onUpdate:function () {
        window.__groundTruthCompare(seam.value);
      } }, 0.09);
    }
    $$('.pipe-card').forEach(function (card, i) {
      t.infrastructure.fromTo($('.job-mark', card), {scaleX:0}, {scaleX:1, duration:0.31, ease:'power2.out'}, 0.1 + i * 0.17);
    });
    t.interface.fromTo('.tline--route', {y:9},
      {y:0, stagger:0.13, duration:0.42, ease:'power3.out'}, 0.12);
    t.journey.fromTo('.journey-bore__path', {strokeDashoffset:1000},
      {strokeDashoffset:0, duration:0.64, ease:'power2.inOut'}, 0.06)
      .fromTo('.journey-era__marker', {scale:0.35}, {scale:1, duration:0.29, stagger:0.1, ease:'back.out(1.2)'}, 0.1)
      .fromTo('.journey-seismic__line', {strokeDashoffset:1200}, {strokeDashoffset:0, duration:0.54, ease:'power2.inOut'}, 0.32);
    t.skills.fromTo('.capability', {y:10}, {y:0, stagger:0.075, duration:0.42, ease:'power3.out'}, 0.09);
    t.proof.fromTo('.record', {y:10}, {y:0, stagger:0.075, duration:0.42, ease:'power3.out'}, 0.09);
    t.contact.fromTo('.contact-card__title, .contact-card__lead, .contact-card__email, .contact-card__socials',
      {y:10}, {y:0, stagger:0.065, duration:0.46, ease:'power3.out'}, 0.08);
  }
  /* ═════════════════════════════════════════════════════════ */
  /* DEPTH GAUGE — click & drag navigation                    */
  /* ═════════════════════════════════════════════════════════ */

  function initDepthGaugeDrag() {
    var track = els.depthGaugeTrack;
    var marker = els.depthMarker;
    var fill = els.depthFill;
    if (!track || !marker) return;

    function getProgressFromY(clientY) {
      var rect = dragTrackRect || track.getBoundingClientRect();
      return clamp((clientY - rect.top) / rect.height, 0, 1);
    }
    /* Perf: the track rect is constant during a drag — cache it at dragstart
       so each mousemove doesn't force a layout read interleaved with the
       writes below. */
    var dragTrackRect = null;

    function scrollToProgress(progress) {
      window.scrollTo({ top: progress * spacerH, behavior: 'auto' });
    }

    /* ── Click on track (jump to position) ── */
    track.addEventListener('mousedown', function (e) {
      /* Only respond to left click */
      if (e.button !== 0) return;
      isDragging = true;
      dragTrackRect = track.getBoundingClientRect();
      marker.classList.add('is-dragging');
      if (fill) fill.classList.add('is-dragging');
      document.body.style.userSelect = 'none';

      var progress = getProgressFromY(e.clientY);
      syncDepth(progress);
      scrollToProgress(progress);
      e.preventDefault();
    });

    /* ── Drag move (document-level) ── */
    function onDragMove(e) {
      if (!isDragging) return;
      e.preventDefault();
      var clientY = e.clientY;
      if (clientY == null && e.touches) clientY = e.touches[0].clientY;
      if (clientY == null) return;
      var progress = getProgressFromY(clientY);
      syncDepth(progress);
      scrollToProgress(progress);
    }

    /* ── Drag end (document-level) ── */
    function onDragEnd() {
      if (!isDragging) return;
      isDragging = false;
      dragTrackRect = null;
      marker.classList.remove('is-dragging');
      if (fill) fill.classList.remove('is-dragging');
      document.body.style.userSelect = '';
      /* Sync ScrollTrigger to actual scroll position */
      if (scrollTriggerInstance) scrollTriggerInstance.update();
    }

    document.addEventListener('mousemove', onDragMove);
    document.addEventListener('mouseup', onDragEnd);

    /* ── Touch support ──
       The document-level touchmove is bound on drag start and unbound on drag
       end, not for the page lifetime. It has to be non-passive (onDragMove
       calls preventDefault to stop the page scrolling under the drag), and a
       permanently-attached non-passive document touchmove disables the
       browser's scroll optimisation across the whole page. That penalty landed
       on touchscreen laptops, which satisfy (any-pointer: fine) and so run the
       depth engine — they'd pay it for every scroll without ever touching the
       gauge. */
    function bindDragMove() {
      document.addEventListener('touchmove', onDragMove, { passive: false });
    }
    function unbindDragMove() {
      document.removeEventListener('touchmove', onDragMove, { passive: false });
    }

    track.addEventListener('touchstart', function (e) {
      isDragging = true;
      dragTrackRect = track.getBoundingClientRect();
      marker.classList.add('is-dragging');
      if (fill) fill.classList.add('is-dragging');
      bindDragMove();
      var clientY = e.touches[0].clientY;
      var progress = getProgressFromY(clientY);
      syncDepth(progress);
      scrollToProgress(progress);
      e.preventDefault();
    }, { passive: false });

    document.addEventListener('touchend', function () { unbindDragMove(); onDragEnd(); });
    document.addEventListener('touchcancel', function () { unbindDragMove(); onDragEnd(); });

    /* ── Click on labels (jump to section) ── */
    function jumpToLabel(lbl) {
      var sectionId = lbl.dataset.section;
      var sec = sectionById[sectionId];
      if (!sec) return;
      navigate(sec, true, true);
    }

    els.depthLabels.forEach(function (lbl) {
      lbl.addEventListener('click', function () {
        jumpToLabel(lbl);
      });
      lbl.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        jumpToLabel(lbl);
      });
    });

    /* ── Keyboard support on track ── */
    track.addEventListener('keydown', function (e) {
      var key = e.key;
      if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'Home' && key !== 'End') return;
      e.preventDefault();
      var currentY = window.scrollY || window.pageYOffset;
      var currentProgress = currentY / spacerH;
      var newProgress = currentProgress;

      if (key === 'ArrowUp') newProgress = clamp(currentProgress - 0.02, 0, 1);
      else if (key === 'ArrowDown') newProgress = clamp(currentProgress + 0.02, 0, 1);
      else if (key === 'Home') newProgress = 0;
      else if (key === 'End') newProgress = 1;

      window.scrollTo({ top: newProgress * spacerH, behavior: prefersRM ? 'auto' : 'smooth' });
    });
  }

  /* ═════════════════════════════════════════════════════════ */
  /* SCROLLABLE STRATUM INNERS — keyboard reachability         */
  /* ═════════════════════════════════════════════════════════ */

  /* Expose only genuine overflow regions to keyboard users. */
  var scrollableRefreshRaf = 0;
  function refreshScrollableInners() {
    scrollableRefreshRaf = 0;
    var containers = $$('.stratum__inner').concat($$('.stratum__visual'));
    containers.forEach(function (box) {
      /* 2px tolerance: sub-pixel layout rounding otherwise reports a fraction
         of a pixel of overflow on boxes that are visually exact. */
      var overflows = box.scrollHeight - box.clientHeight > 2 ||
                      box.scrollWidth - box.clientWidth > 2;
      if (overflows) {
        if (box.getAttribute('tabindex') === '0') return;
        box.setAttribute('tabindex', '0');
        var added = 'tabindex';
        /* Don't overwrite an authored role/label — the galleries have good ones. */
        if (!box.getAttribute('role')) { box.setAttribute('role', 'group'); added += ' role'; }
        if (!box.getAttribute('aria-label') && !box.getAttribute('aria-labelledby')) {
          var section = box.closest('.stratum');
          var title = section && section.querySelector('h1,h2');
          box.setAttribute('aria-label',
            (title ? title.textContent.trim() : 'Section') + ' — scrollable content');
          added += ' aria-label';
        }
        box.setAttribute('data-kbd-scroll', added);
      } else if (box.hasAttribute('data-kbd-scroll')) {
        var mine = box.getAttribute('data-kbd-scroll');
        box.removeAttribute('tabindex');
        if (mine.indexOf('role') !== -1) box.removeAttribute('role');
        if (mine.indexOf('aria-label') !== -1) box.removeAttribute('aria-label');
        box.removeAttribute('data-kbd-scroll');
      }
    });
  }
  function scheduleScrollableRefresh() {
    if (scrollableRefreshRaf) return;
    scrollableRefreshRaf = requestAnimationFrame(refreshScrollableInners);
  }

  /* ─── Nested-scroll edge handoff ───
     The fixed desktop drill uses .stratum__inner as a small overflow viewport
     on short screens. Let it consume the wheel while it has content left, but
     once it reaches an edge explicitly return the gesture to the document.
     Native scroll chaining usually does this, but transformed fixed overlays
     make it inconsistent between browsers and input devices. The page remains
     the sole owner of the gesture at an edge, so ScrollTrigger keeps moving.

     This runs only in the fine-pointer desktop drill. Touch/document-flow
     visitors keep the browser's normal scrolling behaviour unchanged. */
  function initNestedScrollHandoff() {
    /* Perf: cache the active stratum's scroll metrics instead of reading
       scrollHeight/clientHeight/scrollTop on every wheel tick. Refresh on
       section change and on resize (rAF-throttled below). */
    var handoffInner = null;
    var handoffMax = 0;
    function refreshHandoffInner() {
      var inner = document.querySelector('.stratum.is-active .stratum__inner');
      handoffInner = inner;
      handoffMax = inner ? (inner.scrollHeight - inner.clientHeight) : 0;
    }
    document.addEventListener('wheel', function (e) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !e.deltaY) return;

      var target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      var inner = target.closest('.stratum__inner');
      if (!inner || !inner.closest('.stratum.is-active')) return;
      if (inner !== handoffInner) refreshHandoffInner();
      var maxScroll = handoffMax;
      if (maxScroll <= 1) return;

      var atTop = inner.scrollTop <= 1;
      var atBottom = inner.scrollTop >= maxScroll - 1;
      if (!((e.deltaY < 0 && atTop) || (e.deltaY > 0 && atBottom))) return;

      /* Wheel deltas may be reported in lines or pages; window.scrollBy uses
         pixels, so preserve the gesture's physical distance before handing it
         to the master page scroller. */
      var delta = e.deltaY;
      if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) {
        var lineHeight = parseFloat(window.getComputedStyle(inner).lineHeight);
        delta *= isFinite(lineHeight) ? lineHeight : 16;
      } else if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
        delta *= window.innerHeight;
      }

      e.preventDefault();
      window.scrollBy({ top: delta, left: 0, behavior: 'auto' });
    }, { passive: false });

    /* Refresh the cached metrics when the active stratum changes (section
       change dispatches a 'stratumchange' document event) or the viewport
       resizes. */
    document.addEventListener('stratumchange', refreshHandoffInner);
    var handoffResizeRaf = 0;
    window.addEventListener('resize', function () {
      if (!handoffResizeRaf) {
        handoffResizeRaf = requestAnimationFrame(function () { handoffResizeRaf = 0; refreshHandoffInner(); });
      }
    }, { passive: true });
  }

  /* ═════════════════════════════════════════════════════════ */
  /* KEYBOARD NAV                                              */
  /* ═════════════════════════════════════════════════════════ */

  function initKeyboard() {
    if (!isDesktop) return;
    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return;
      var active = document.activeElement;
      if (active && !active.matches('body,html,h1[tabindex],h2[tabindex]')) return;
      if (/^[1-9]$/.test(e.key)) {
        e.preventDefault();
        navigate(SECTIONS[Number(e.key) - 1], true, true);
      }
    });
  }
  function initBreakpointReload() {
    // Match the head capability check. Touch keyboards do not affect the
    // mode because a fine, hover-capable pointer is also required.
    var mq = window.matchMedia('(min-width: 768px) and (min-height: 480px) and (any-pointer: fine) and (any-hover: hover) and (prefers-reduced-motion: no-preference)');
    var initialCapable = mq.matches;
    var pending = null;

    function handleBreakpointChange(e) {
      if (e.matches === initialCapable) return;
      if (pending) clearTimeout(pending);
      var current = isDesktop ? SECTIONS[currentSection] : SECTIONS.find(function (sec) {
        var box = sectionEls[sec.index].getBoundingClientRect();
        return box.top <= innerHeight / 2 && box.bottom >= innerHeight / 2;
      });
      /* Debounce: a resize storm (window drag, devtools panel toggle)
         fires many events in a row — only act once it settles. */
      pending = setTimeout(function () {
        if (mq.matches === initialCapable) return;
        if (current && (location.hash || current.index)) history.replaceState(null, '', '#' + current.id);
        window.location.reload();
      }, 400);
    }

    try {
      mq.addEventListener('change', handleBreakpointChange);
    } catch (e) {
      mq.addListener(handleBreakpointChange);
    }
  }
  function initScrollEngine() {
    gsap.registerPlugin(ScrollTrigger);
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    scrollTriggerInstance = ScrollTrigger.create({
      trigger: $('#scroll-spacer'), start: 'top top', end: 'bottom bottom',
      onUpdate: function (self) {
        // A resize can clamp scrollY and emit a scroll before refresh. Never
        // switch chapters or blur the selected action using the old geometry.
        if (!isDragging && measuredHeight === innerHeight) syncDepth(self.progress);
      },
      onRefresh: function (self) {
        if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
        var travel = self.end - self.start;
        var resized = measuredHeight && measuredHeight !== innerHeight && travel > 0;
        measuredHeight = innerHeight;
        spacerH = travel;
        measureDepthTrack();
        prevHud.fill = '';
        if (resized) {
          self.scroll(self.start + depthProgress * travel);
          self.update();
        }
        syncDepth(self.progress);
      }
    });
    measureSpacerHeight();
    initDepthGaugeDrag();
    initKeyboard();
    initNestedScrollHandoff();
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) {
        scrollTriggerInstance.refresh();
        syncDepth(scrollTriggerInstance.progress);
      }
    });
  }

  function start() {
    isDesktop = isDesktop && typeof gsap !== 'undefined' && typeof ScrollTrigger !== 'undefined';
    window.__canDepthDrill = isDesktop;
    document.documentElement.classList.remove('depth-pending', 'flow-pending');
    document.documentElement.classList.toggle('can-depth-drill', isDesktop);
    document.body.classList.add(isDesktop ? 'is-desktop-depth' : 'is-mobile-flow');
    cacheElements();
    initNavigation();
    initComparison();
    initInspector();
    var initial = fragment();
    if (isDesktop) {
      buildSectionTimelines();
      initScrollEngine();
      navigate(initial || SECTIONS[0], false, false);
    } else if (initial) {
      navigate(initial, false, false);
    }
    // Native fragment processing can reset focus after DOMContentLoaded.
    // Do not steal it back from someone who has already started tabbing.
    if (initial) window.addEventListener('pageshow', function () {
      requestAnimationFrame(function () {
        if (fragment() !== initial || document.activeElement !== document.body) return;
        var target = sectionEls[initial.index];
        if (!target.inert) $('h1, h2', target).focus({ preventScroll:true });
      });
    }, { once:true });
    window.addEventListener('groundtruth:renderer', function () {
      if (scrollTriggerInstance) pushSectionToBackground(scrollTriggerInstance.progress);
    });
    // Publish before deferred renderers load; they use the latch on a late start.
    document.body.classList.add('is-ready', 'is-surface-locked');
    window.__surfaceLocked = true;
    window.dispatchEvent(new CustomEvent('hero:surface-lock'));
    if (!initial && !prefersRM && typeof gsap !== 'undefined') {
      gsap.from('.hero__word', {y:14, duration:0.7, stagger:0.08, ease:'power3.out', clearProps:'transform'});
      gsap.from('.survey-brackets span', {scale:0, duration:0.32, stagger:0.04, ease:'power4.out', clearProps:'transform'});
    }
    requestAnimationFrame(refreshScrollableInners);
    window.addEventListener('resize', scheduleScrollableRefresh, { passive:true });
    if (document.fonts) document.fonts.ready.then(scheduleScrollableRefresh);
    initBreakpointReload();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();