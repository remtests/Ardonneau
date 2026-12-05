/* =====================================================================
   neige.js : flocons de neige (page d'ACCUEIL uniquement, du 1er au 25 décembre)
   - les flocons tombent et DÉFILENT AVEC LA PAGE (ils sont accrochés à la page,
     pas à l'écran) ; la neige déposée est dessinée dans de petits canvas posés DANS la page :
     c'est le navigateur qui les fait défiler avec le contenu, donc sans aucun retard ;
   - ils se déposent sur les LIGNES DE TEXTE (titres, paragraphes…), sur les IMAGES
     (photos, logo : la neige épouse la silhouette du logo) et sur les boutons,
     et forment des TAS qui grossissent peu à peu ;
   - chaque flocon se pose sur UN SEUL élément (le premier qu'il rencontre) et reste
     collé à cet élément ;
   - la souris (ou le doigt) pousse les flocons et balaie la neige déposée ;
   - rien ne se lance si l'utilisateur a demandé « mouvement réduit » dans son système.
   Pour tester hors saison : ajouter ?neige à l'adresse (ex. index.html?neige).
   ===================================================================== */
(function () {
  'use strict';

  /* ---------- RÉGLAGES ---------- */
  const MOIS = 11;                 /* 11 = décembre (0 = janvier) */
  const JOUR_DEBUT = 1, JOUR_FIN = 25;
  const DENSITE = 7;               /* 1 flocon pour N pixels de largeur d'écran (plus petit = plus de neige) */
  const MAX_FLOCONS = 220;         /* plafond de flocons qui tombent en même temps à l'écran */
  const VITESSE = 1;               /* vitesse de chute : 0.7 = lent · 1.5 = rapide */
  const VENT = .15;                /* dérive horizontale moyenne */
  const ACCUMULATION = 1;          /* vitesse de formation des tas : 0.5 = lent · 2 = rapide */
  const RAYON_SOURIS = 170;        /* zone d'action de la souris, en pixels (avant : 75) */
  const FORCE_SOURIS = 1;          /* intensité de l'effet de la souris : 0.5 = doux · 2 = fort. La force varie linéairement
                                      avec la distance au pointeur : maximale au centre, nulle au bord du rayon */
  /* éléments sur lesquels la neige se dépose. mode : 'texte' (chaque ligne de texte),
     'img' (image : la neige suit la silhouette), 'bloc' (rectangle). « apres » = délai en ms
     (certains éléments apparaissent en fondu au chargement). */
  const CIBLES = [
    { sel: '.hero h1 img', mode: 'img', apres: 3200 },
    { sel: '.hero p', mode: 'texte', apres: 3200 },
    { sel: '.photo', mode: 'bloc' },
    { sel: '.texte h2', mode: 'texte' },
    { sel: '.texte p', mode: 'texte' },
    { sel: '.bouton', mode: 'bloc' },
    { sel: 'footer .marque img', mode: 'img' },
    { sel: 'footer h3', mode: 'texte' },
    { sel: 'footer .infos p', mode: 'texte' }
  ];

  /* ---------- SAISON ---------- */
  const auj = new Date();
  const saison = auj.getMonth() === MOIS && auj.getDate() >= JOUR_DEBUT && auj.getDate() <= JOUR_FIN;
  const force = /[?&]neige\b/.test(location.search);
  if (!saison && !force) return;
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) return;

  /* ---------- CANVAS DES FLOCONS EN CHUTE (fixe à l'écran ; calculs en coordonnées de la PAGE) ---------- */
  const cv = document.createElement('canvas');
  cv.setAttribute('aria-hidden', 'true');
  /* z-index 10 : devant le contenu, derrière le menu (z-index 20) */
  Object.assign(cv.style, { position: 'fixed', top: '0', left: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '10' });
  document.body.appendChild(cv);
  const ctx = cv.getContext('2d');
  let W = 0, H = 0;
  function taille() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  taille();
  let forcer = true;   /* force le recalcul des lignes de texte */
  addEventListener('resize', () => { taille(); forcer = true; });
  addEventListener('load', () => { forcer = true; });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { forcer = true; });

  /* ---------- SUPPORTS : chaque support = une « ligne » de neige découpée en colonnes ---------- */
  const BIN = 3;      /* largeur d'une colonne de neige, en pixels */
  const PENTE = 1;    /* différence de hauteur max entre deux colonnes voisines (angle du tas) */
  const elems = CIBLES.flatMap(c => [...document.querySelectorAll(c.sel)].map(el =>
    ({ el, mode: c.mode, apres: c.apres || 0, ps: [], tt: -1e9, pret: false, proche: false, recoit: false })));
  const entete = document.getElementById('haut');
  const debut = performance.now();
  let plats = [];     /* liste à plat de tous les supports */

  function nouveauSupport() {
    return { left: 0, top: 0, w: 0, hg: 0, n: 0, h: new Float32Array(0), prof: new Float32Array(0), ok: new Uint8Array(0), cap: 6, used: false, sale: false, silKey: '', silAttente: false, dirty: true, cv: null, cx: null, pl: NaN, pt: NaN, cw: 0, ch: 0 };
  }

  /* LISSAGE du profil d'une image : sans cela, entre deux lettres (ou au creux d'un V, d'un A…) le profil plonge
     de plusieurs dizaines de pixels d'une colonne à l'autre, et le tas de neige y dessine de longs « fils » verticaux.
     1) la neige COMBLE les creux étroits : elle ne peut pas descendre plus vite que PENTE_MAX px par colonne
        (comme de la vraie neige, qui fait un pont entre deux lettres au lieu de tomber dans l'interstice) ;
     2) un léger flou arrondit les angles, sans jamais passer sous le haut des lettres. */
  const PENTE_MAX = 2;   /* dénivelé maximal (px) entre deux colonnes voisines : plus petit = creux plus comblés */
  function lisseProfil(prof) {
    const n = prof.length;
    for (let i = 1; i < n; i++) prof[i] = Math.min(prof[i], prof[i - 1] + PENTE_MAX);
    for (let i = n - 2; i >= 0; i--) prof[i] = Math.min(prof[i], prof[i + 1] + PENTE_MAX);
    const ref = Float32Array.from(prof);
    for (let passe = 0; passe < 3; passe++) {
      let prev = prof[0];
      for (let i = 0; i < n; i++) {
        const cur = prof[i], nxt = i + 1 < n ? prof[i + 1] : cur;
        prof[i] = (prev + 2 * cur + nxt) / 4; prev = cur;
      }
    }
    for (let i = 0; i < n; i++) prof[i] = Math.min(prof[i], ref[i]);   /* jamais plus bas que le comblement : la neige reste au-dessus des lettres */
  }

  /* silhouette d'une image : pour chaque colonne, hauteur du premier pixel opaque (impossible si le navigateur
     bloque la lecture des pixels, par ex. en ouvrant le fichier directement : on retombe sur le rectangle) */
  function silhouette(img, n, hPx) {
    try {
      if (!img.complete || !img.naturalWidth) return null;
      const ch = Math.max(8, Math.round(hPx / BIN));
      const c = document.createElement('canvas'); c.width = n; c.height = ch;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0, n, ch);
      const d = x.getImageData(0, 0, n, ch).data;
      const prof = new Float32Array(n).fill(NaN), ok = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < ch; j++) if (d[(j * n + i) * 4 + 3] > 60) { prof[i] = j * hPx / ch; ok[i] = 1; break; }
      }
      let der = NaN;   /* colonnes vides : on recopie la voisine pour garder un tracé continu */
      for (let i = 0; i < n; i++) { if (ok[i]) der = prof[i]; else prof[i] = der; }
      der = NaN;
      for (let i = n - 1; i >= 0; i--) { if (ok[i]) der = prof[i]; else if (isNaN(prof[i])) prof[i] = der; }
      for (let i = 0; i < n; i++) if (isNaN(prof[i])) prof[i] = 0;
      lisseProfil(prof);
      return { prof, ok };
    } catch (e) { return null; }
  }

  function geometrie(p, e, left, top, w, hg, dessus) {   /* dessus = lignes de texte situées au-dessus (elles cachent une partie de celle-ci) */
    p.left = left; p.top = top; p.w = w; p.hg = hg;
    const n = Math.max(2, Math.ceil(w / BIN));
    const cle = e.mode === 'img' ? n + 'x' + Math.round(hg) : String(n);
    if (n !== p.n) {   /* largeur changée : on garde la forme des tas */
      const h2 = new Float32Array(n);
      for (let i = 0; i < n; i++) h2[i] = p.n ? p.h[Math.min(p.n - 1, Math.floor(i * p.n / n))] : 0;
      p.h = h2; p.n = n; p.dirty = true;
    }
    if (cle !== p.silKey || (p.silAttente && e.mode === 'img' && e.el.complete)) {
      p.silKey = cle; p.silAttente = false;
      let s = null;
      if (e.mode === 'img') { s = silhouette(e.el, n, hg); p.silAttente = !e.el.complete; }
      p.prof = s ? s.prof : new Float32Array(n);
      p.ok = s ? s.ok : new Uint8Array(n).fill(1);
      for (let i = 0; i < n; i++) if (!p.ok[i]) p.h[i] = 0;
      p.dirty = true;
    }
    if (e.mode === 'texte') {   /* une ligne est cachée là où la ligne du dessus la recouvre : pas de neige à cet endroit */
      p.ok = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const x = left + Math.min(w, i * BIN + BIN / 2);
        p.ok[i] = dessus.some(l => x >= l.left && x <= l.left + l.w) ? 0 : 1;
        if (!p.ok[i]) { if (p.h[i]) p.dirty = true; p.h[i] = 0; }
      }
    }
    const cap = e.mode === 'texte' ? Math.max(4, Math.min(10, hg * .3)) : Math.max(6, Math.min(16, w / 18));
    if (Math.abs(cap - p.cap) > .01) { p.cap = cap; p.dirty = true; }
  }

  /* lignes de texte d'un élément : un support par ligne (la neige se pose sur le haut des mots) */
  function lignesTexte(el, sx, sy) {
    const rg = document.createRange(); rg.selectNodeContents(el);
    const rs = [...rg.getClientRects()].filter(r => r.width > 3 && r.height > 6 && r.height < 200)
      .sort((a, b) => a.top - b.top || a.left - b.left);
    const L = [];
    for (const r of rs) {
      const g = L.find(l => Math.abs(l.top - r.top) < r.height * .5);
      if (g) { g.left = Math.min(g.left, r.left); g.right = Math.max(g.right, r.right); g.top = Math.min(g.top, r.top); g.bottom = Math.max(g.bottom, r.bottom); }
      else L.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
    return L.map(l => ({ left: l.left + sx, top: l.top + sy, w: l.right - l.left, hg: l.bottom - l.top }));
  }

  function majElems(t, sx, sy) {
    const hb = entete ? entete.getBoundingClientRect().bottom : 0;
    let refait = false;
    for (const e of elems) {
      const r = e.el.getBoundingClientRect();
      e.proche = r.width > 8 && r.height > 2 && r.bottom > -H && r.top < 2 * H;
      const cl = e.el.classList;
      e.pret = !((cl.contains('rev') || cl.contains('photo')) && !cl.contains('vu')) && t - debut >= e.apres;
      e.recoit = e.proche && e.pret;
      if (!e.proche) continue;
      if (e.mode === 'texte') {
        if (forcer || t - e.tt > 300 || e.ps.length === 0) {
          e.tt = t;
          const L = lignesTexte(e.el, sx, sy);
          if (L.length !== e.ps.length) { e.ps.slice(L.length).forEach(p => p.cv && p.cv.remove()); e.ps.length = Math.min(e.ps.length, L.length); while (e.ps.length < L.length) e.ps.push(nouveauSupport()); refait = true; }
          L.forEach((l, i) => geometrie(e.ps[i], e, l.left, l.top, l.w, l.hg, L.slice(0, i)));
        }
      } else {
        if (!e.ps.length) { e.ps.push(nouveauSupport()); refait = true; }
        geometrie(e.ps[0], e, r.left + sx, r.top + sy, r.width, r.height, []);
      }
    }
    forcer = false;
    if (refait || !plats.length) plats = elems.flatMap(e => e.ps);
    for (const e of elems) for (const p of e.ps) p.recoit = e.recoit;
    return hb;
  }

  function ajoute(p, i, a) {
    if (i < 0 || i >= p.n || !p.ok[i]) return;
    const h = p.h;
    h[i] += a;
    if (h[i] > p.cap) {   /* colonne pleine : le surplus glisse vers la colonne voisine la plus basse (même support) */
      const ex = h[i] - p.cap; h[i] = p.cap;
      let best = -1;
      for (let k = 1; k <= 6 && best < 0; k++) {
        for (const s of [-1, 1]) {
          const j = i + s * k;
          if (j >= 0 && j < p.n && p.ok[j] && h[j] < p.cap - .2) { best = j; break; }
        }
      }
      if (best >= 0) h[best] = Math.min(p.cap, h[best] + ex);
    }
    p.sale = true; p.used = true; p.dirty = true;
  }

  function tasse(p) {   /* éboulement : la neige forme des tas à pente douce, pas des falaises */
    const h = p.h, pr = p.prof; let bouge = false;
    for (let i = 0; i < p.n - 1; i++) {
      if (!p.ok[i] || !p.ok[i + 1]) continue;
      const d = (h[i] - pr[i]) - (h[i + 1] - pr[i + 1]);   /* différence d'altitude de la surface */
      if (d > PENTE && h[i] > 0) {
        const t = Math.min(h[i], (d - PENTE) * .25); h[i] -= t; h[i + 1] += t; bouge = true;
      } else if (d < -PENTE && h[i + 1] > 0) {
        const t = Math.min(h[i + 1], (-d - PENTE) * .25); h[i + 1] -= t; h[i] += t; bouge = true;
      }
    }
    p.sale = bouge; if (bouge) p.dirty = true;
  }

  /* ---------- NEIGE DÉPOSÉE : un canvas par support, positionné dans la page ---------- */
  const PAD = 6;   /* marge autour du tas pour la lueur */
  function dessinePile(p) {
    p.dirty = false;
    const dpr = Math.min(2, devicePixelRatio || 1);
    let maxP = 0; for (let i = 0; i < p.n; i++) if (p.prof[i] > maxP) maxP = p.prof[i];
    const haut = Math.ceil(p.cap) + PAD + 2, cw = Math.ceil(p.w) + 2 * PAD, ch = haut + Math.ceil(maxP) + PAD;
    if (!p.cv) {
      p.cv = document.createElement('canvas'); p.cv.setAttribute('aria-hidden', 'true');
      Object.assign(p.cv.style, { position: 'absolute', pointerEvents: 'none', zIndex: '10' });
      document.body.appendChild(p.cv); p.cx = p.cv.getContext('2d'); p.cw = p.ch = 0;
    }
    if (cw !== p.cw || ch !== p.ch || p.dpr !== dpr) {
      p.cw = cw; p.ch = ch; p.dpr = dpr; p.haut = haut;
      p.cv.width = Math.round(cw * dpr); p.cv.height = Math.round(ch * dpr);
      p.cv.style.width = cw + 'px'; p.cv.style.height = ch + 'px';
    }
    p.haut = haut;
    const c = p.cx;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, cw, ch);
    c.fillStyle = 'rgba(255,255,255,.97)';
    c.shadowColor = 'rgba(190,215,255,.9)'; c.shadowBlur = 4;
    const xs = i => PAD + Math.min(p.w, i * BIN + BIN / 2);
    const taper = i => Math.min(1, Math.min(xs(i) - PAD, p.w + PAD - xs(i)) / 10);   /* le tas s'effile vers les bords */
    c.beginPath();
    let i = 0;
    while (i < p.n) {   /* un tas = une suite de colonnes non vides */
      if (p.h[i] < .12) { i++; continue; }
      let j = i; while (j + 1 < p.n && p.h[j + 1] >= .12) j++;
      const a = Math.max(0, i - 1), z = Math.min(p.n - 1, j + 1);   /* une colonne de plus de chaque côté : bord arrondi */
      c.moveTo(xs(a), haut + p.prof[a] + 1.5);
      for (let k = a; k <= z; k++) c.lineTo(xs(k), haut + p.prof[k] - p.h[k] * taper(k));
      for (let k = z; k >= a; k--) c.lineTo(xs(k), haut + p.prof[k] + 1.5);
      c.closePath();
      i = j + 1;
    }
    c.fill();
  }
  function placePile(p) {   /* position dans la page (suit l'élément si celui-ci bouge) */
    const l = Math.round((p.left - PAD) * 10) / 10, t = Math.round((p.top - p.haut) * 10) / 10;
    if (l !== p.pl) { p.cv.style.left = l + 'px'; p.pl = l; }
    if (t !== p.pt) { p.cv.style.top = t + 'px'; p.pt = t; }
  }

  /* ---------- FLOCONS (coordonnées de la page) ---------- */
  const flocons = [];
  function nouveau(x, y) {
    const r = 1 + Math.random() * 2.3;
    return { x, y, r, vx: 0, vy: 0, vt: (.7 + r * .5) * VITESSE, ph: Math.random() * 6.283, fq: .01 + Math.random() * .02 };
  }
  const cible = () => Math.max(50, Math.min(MAX_FLOCONS, Math.round(W / DENSITE)));
  let lastSy = scrollY, acc = 0;
  for (let i = 0, n = Math.round(cible() * .6); i < n; i++) {
    const f = nouveau(Math.random() * W, lastSy + Math.random() * H); f.vy = f.vt; flocons.push(f);
  }

  /* ---------- SOURIS ---------- */
  let mx = -1e4, my = -1e4, mvx = 0, mvy = 0, souris = false;
  addEventListener('pointermove', e => {
    if (souris) { mvx = mvx * .5 + (e.clientX - mx) * .5; mvy = mvy * .5 + (e.clientY - my) * .5; }
    mx = e.clientX; my = e.clientY; souris = true;
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { souris = false; mvx = mvy = 0; });

  function balaie(sy) {   /* la souris emporte la neige déposée */
    const vit = Math.hypot(mvx, mvy);
    if (!souris || vit < 1.5 || flocons.length > MAX_FLOCONS + 500) return;
    const R = RAYON_SOURIS, mY = my + sy;
    for (const p of plats) {
      if (!p.used) continue;
      if (mx < p.left - R || mx > p.left + p.w + R || mY < p.top - R - 20 || mY > p.top + R + 40) continue;
      const i0 = Math.max(0, Math.floor((mx - R - p.left) / BIN)), i1 = Math.min(p.n - 1, Math.floor((mx + R - p.left) / BIN));
      for (let i = i0; i <= i1; i++) {
        const h = p.h[i]; if (h < .08) continue;
        const bx = p.left + i * BIN + BIN / 2, by = p.top + p.prof[i] - h / 2;
        const d = Math.hypot(bx - mx, by - mY); if (d > R) continue;
        const k = (1 - d / R) * FORCE_SOURIS, rem = Math.min(h, .05 * vit * k + .02);
        p.h[i] = h - rem; p.sale = true; p.dirty = true;
        if (Math.random() < rem * 1.6) {
          const f = nouveau(bx, by);
          f.r = 1 + Math.random() * 1.6;
          f.vx = mvx * .35 + (Math.random() - .5) * 1.5;
          f.vy = mvy * .35 - 1 - Math.random() * 1.5;
          flocons.push(f);
        }
      }
    }
  }

  /* ---------- BOUCLE ---------- */
  let dernier = performance.now();
  let nVis = 0;
  function boucle(t) {
    const dt = Math.min(2, (t - dernier) / 16.67 || 1); dernier = t;
    const sy = scrollY, sx = scrollX;
    const hb = majElems(t, sx, sy);
    const d = sy - lastSy; lastSy = sy;
    mvx *= Math.pow(.85, dt); mvy *= Math.pow(.85, dt);
    const vit = Math.hypot(mvx, mvy), s = Math.min(1, vit / 8), R = RAYON_SOURIS, R2 = R * R;
    balaie(sy);

    /* la page défile : on sème de la neige dans la bande d'écran qui vient d'apparaître */
    const cn = cible();
    acc += cn * Math.abs(d) / H;
    while (acc >= 1) {
      acc--;
      const f = nouveau(Math.random() * W, d > 0 ? sy + H - Math.random() * d : sy + Math.random() * -d);
      f.vy = f.vt; flocons.push(f);
    }
    /* chute normale : de nouveaux flocons arrivent par le haut */
    if (nVis < cn && Math.random() < .6 * dt) flocons.push(nouveau(sx + Math.random() * (W + 100) - 50, sy - 10));

    nVis = 0;
    const plage = plats.filter(p => p.recoit && p.top > sy + hb + 4 && p.top < sy + H - 4);   /* supports qui peuvent recevoir un flocon maintenant */
    for (let k = flocons.length - 1; k >= 0; k--) {
      const f = flocons[k];
      f.ph += f.fq * dt;
      f.vx += (Math.sin(f.ph) * .5 + VENT - f.vx) * .04 * dt;
      f.vy += (f.vt - f.vy) * .03 * dt;
      if (souris) {
        const dx = f.x - mx, dy = (f.y - sy) - my, d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const dd = Math.sqrt(d2) || 1, q = (1 - dd / R) * FORCE_SOURIS;   /* proportionnel à la proximité du pointeur */
          f.vx += (mvx * .06 * q + dx / dd * q * 1.2 * s) * dt;
          f.vy += (mvy * .06 * q + dy / dd * q * 1.2 * s) * dt;
        }
      }
      f.vx = Math.max(-14, Math.min(14, f.vx)); f.vy = Math.max(-14, Math.min(14, f.vy));
      const py = f.y;
      f.x += f.vx * dt; f.y += f.vy * dt;

      let posee = false;
      if (f.vy > 0) {
        let best = null, bi = 0, bsy = 1e9;
        for (const p of plage) {
          if (f.x < p.left + 1 || f.x > p.left + p.w - 1) continue;
          const i = Math.min(p.n - 1, Math.floor((f.x - p.left) / BIN));
          if (!p.ok[i]) continue;
          const surf = p.top + p.prof[i] - p.h[i];
          if (py + f.r * .4 <= surf && f.y + f.r * .4 >= surf && surf < bsy) { best = p; bi = i; bsy = surf; }
        }
        if (best) {   /* le flocon se pose sur CE support uniquement et disparaît des flocons en chute */
          const a = (1 + f.r * .9) * ACCUMULATION;
          ajoute(best, bi, a * .4); ajoute(best, bi - 1, a * .2); ajoute(best, bi + 1, a * .2);
          ajoute(best, bi - 2, a * .1); ajoute(best, bi + 2, a * .1);
          posee = true;
        }
      }
      if (posee || f.y > sy + H + 40 || f.y < sy - H * 1.2 || f.x < -80 || f.x > W + 80) { flocons[k] = flocons[flocons.length - 1]; flocons.pop(); }
      else if (f.y > sy - 20) nVis++;
    }

    for (const p of plats) if (p.sale) tasse(p);

    /* neige déposée : un petit canvas par support, posé dans la page (il défile avec elle) */
    for (const p of plats) { if (!p.used) continue; if (p.dirty) dessinePile(p); placePile(p); }

    /* flocons en chute (la page défile : on soustrait le défilement) */
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    ctx.beginPath();
    for (const f of flocons) { const fy = f.y - sy; ctx.moveTo(f.x - sx + f.r, fy); ctx.arc(f.x - sx, fy, f.r, 0, 6.2832); }
    ctx.fill();

    requestAnimationFrame(boucle);
  }
  requestAnimationFrame(boucle);
})();
