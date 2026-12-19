'use strict';
// Récepteur Reflet : appairage (QR ou code), signalisation WebSocket, affichage WebRTC.
// Aucun réseau hors du téléphone : pas de STUN/TURN, pas de ressource externe.
(function () {
  // Jamais dans le cadre d'un autre site : il pourrait tromper l'utilisateur sur ce qu'il touche.
  if (window.top !== window.self) { document.body.textContent = ''; return; }
  const $ = (id) => document.getElementById(id);
  const show = (id) => {
    for (const s of ['screen-code', 'screen-live', 'screen-ended']) $(s).hidden = s !== id;
  };
  const wsUrl = () => 'ws://' + location.host + '/ws';

  let ws = null;        // connexion de la session en cours (après appairage)
  let waitWs = null;    // connexion en attente du scan du QR
  let codeWs = null;    // connexion du code de secours
  let pc = null;
  let closing = false;
  const control = { on: false, blocked: false, channel: null };
  let sessionStarted = false;
  let sessionStartMs = 0;

  const REASONS = {
    code_disabled: 'Sur le téléphone, appuyez d\'abord sur « Pas de caméra ? Utiliser un code », puis saisissez le code affiché.',
    bad_code: 'Code incorrect. Vérifiez le code affiché sur le téléphone.',
    expired: 'Ce code a expiré. Saisissez le nouveau code affiché sur le téléphone.',
    busy: 'Le téléphone partage déjà son écran avec un autre ordinateur.',
    locked: 'Trop de codes incorrects. Patientez quelques instants, puis saisissez le nouveau code.',
    refused: 'La connexion a été refusée sur le téléphone.',
  };

  // ---------- Session (commune aux deux appairages) ----------

  function end(reason) {
    if (closing) return;
    closing = true;
    try { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'bye' })); } catch (_) {}
    for (const s of [ws, waitWs, codeWs]) { try { s && s.close(); } catch (_) {} }
    try { pc && pc.close(); } catch (_) {}
    closePip(); // sinon une image figée resterait au premier plan
    $('video').srcObject = null;
    if (reason) $('ended-reason').textContent = reason;
    if (sessionStartMs) {
      const t = Math.round((Date.now() - sessionStartMs) / 1000);
      $('ended-duration').textContent = 'Durée du partage : ' + (t >= 60 ? Math.floor(t / 60) + ' min ' : '') + (t % 60) + ' s.';
      $('ended-duration').hidden = false;
    }
    show('screen-ended');
    burstConfetti();
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function setupPeer() {
    pc = new RTCPeerConnection({ iceServers: [] });
    pc.ontrack = (ev) => {
      // Latence minimale : afficher les images dès leur arrivée.
      // (le son garde la réserve choisie par le navigateur, sinon il grésille).
      if (ev.track.kind === 'video') {
        videoReceiver = ev.receiver;
        delayVideo(0);
        $('waiting').hidden = true;
      }
      if (!$('video').srcObject) $('video').srcObject = new MediaStream();
      $('video').srcObject.addTrack(ev.track);
    };
    pc.ondatachannel = (ev) => { if (ev.channel.label === 'control') setupControl(ev.channel); };
    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      send({ type: 'ice', candidate: {
        candidate: ev.candidate.candidate,
        sdpMid: ev.candidate.sdpMid,
        sdpMLineIndex: ev.candidate.sdpMLineIndex,
      } });
    };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'failed' || st === 'disconnected' || st === 'closed') {
        end('La connexion avec le téléphone a été perdue.');
      }
    };
  }

  // Opus est annoncé en mono par défaut par Chrome : on demande la stéréo, pour la musique et les vidéos.
  function stereo(sdp) {
    const m = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp);
    if (!m) return sdp;
    return sdp.replace(new RegExp('(a=fmtp:' + m[1] + ' [^\\r\\n]*)'), '$1;stereo=1;maxaveragebitrate=160000');
  }

  // ---------- Son du téléphone ----------
  // Les navigateurs refusent le son automatique si l'utilisateur n'a pas encore cliqué dans la page
  // (cas du QR) : le bouton « Activer le son » est alors mis en avant.
  let phoneAudio = false;
  let videoReceiver = null;

  // Image et son. Sans le son, l'image s'affiche dès son arrivée (latence minimale). Avec le son, le
  // navigateur garde une réserve contre les irrégularités du Wi‑Fi ; elle varie, et l'image prendrait de
  // l'avance. On mesure donc cette réserve chaque seconde et on retarde l'image d'autant.
  const AV_OFFSET_MS = 100;      // écart restant mesuré : capture du son et sortie audio du PC
  const MAX_VIDEO_DELAY_MS = 600;
  let videoDelay = 0;

  function delayVideo(ms) {
    videoDelay = ms;
    try { videoReceiver.jitterBufferTarget = ms; } catch (_) {}
    try { videoReceiver.playoutDelayHint = ms / 1000; } catch (_) {}
  }

  let lastAudio = null;
  async function alignVideo() {
    if (!pc || !videoReceiver) return;
    if (!phoneAudio || $('video').muted) { lastAudio = null; if (videoDelay) delayVideo(0); return; }
    let a = null;
    (await pc.getStats()).forEach((x) => { if (x.type === 'inbound-rtp' && x.kind === 'audio') a = x; });
    if (!a) return;
    const prev = lastAudio;
    lastAudio = a;
    const n = prev ? a.jitterBufferEmittedCount - prev.jitterBufferEmittedCount : 0;
    if (n <= 0) return;
    const audioDelay = 1000 * (a.jitterBufferDelay - prev.jitterBufferDelay) / n;
    const target = Math.round(Math.min(MAX_VIDEO_DELAY_MS, Math.max(0, audioDelay + AV_OFFSET_MS)));
    if (Math.abs(target - videoDelay) >= 15) delayVideo(target); // évite les micro-ajustements
  }
  setInterval(() => { alignVideo().catch(() => {}); }, 1000);

  function showSound() {
    const muted = $('video').muted;
    $('sound').hidden = !phoneAudio;
    $('sound').classList.toggle('muted', muted);
    $('sound-label').textContent = muted ? 'Activer le son' : 'Couper le son';
  }

  async function setMuted(muted) {
    const v = $('video');
    v.muted = muted;
    try { await v.play(); } catch (_) { v.muted = true; v.play().catch(() => {}); }
    showSound();
  }

  function setPhoneAudio(on) {
    phoneAudio = on;
    const allowed = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    setMuted(!(on && allowed));
  }

  $('sound').addEventListener('click', () => setMuted(!$('video').muted));

  // La session démarre sur la connexion qui reçoit l'offre ; les autres sont fermées.
  function adopt(sock) {
    sessionStarted = true;
    sessionStartMs = Date.now();
    ws = sock;
    for (const s of [waitWs, codeWs]) if (s && s !== sock) { try { s.close(); } catch (_) {} }
    waitWs = codeWs = null;
  }

  async function onSessionMessage(m, sock) {
    switch (m.type) {
      case 'offer': {
        if (typeof m.sdp !== 'string') return;
        adopt(sock);
        show('screen-live');
        setupPeer();
        await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
        const answer = await pc.createAnswer();
        answer.sdp = stereo(answer.sdp);
        await pc.setLocalDescription(answer);
        send({ type: 'answer', sdp: answer.sdp });
        return true;
      }
      case 'audio':
        if (sock === ws && typeof m.on === 'boolean') setPhoneAudio(m.on);
        return true;
      case 'ice':
        if (sock === ws && pc && m.candidate && typeof m.candidate.candidate === 'string') {
          try { await pc.addIceCandidate(m.candidate); } catch (_) {}
        }
        return true;
      case 'bye':
        if (sock === ws) end('Le téléphone a arrêté le partage. Au revoir !');
        return true;
    }
    return false;
  }

  function parse(ev) {
    try { const m = JSON.parse(ev.data); return m && typeof m.type === 'string' ? m : null; } catch (_) { return null; }
  }

  function onSessionClose(sock) {
    if (sock === ws && sessionStarted) end('Le téléphone a arrêté le partage. Au revoir !');
  }

  // ---------- Confettis de fin de partage ----------
  // Gerbe qui jaillit de l'ouverture du cotillon, monte, retombe en tournoyant et s'estompe.
  // Animations CSS (exécutées par le navigateur) ; rien si l'utilisateur limite les animations.
  function burstConfetti() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const box = document.querySelector('.party').getBoundingClientRect();
    const ox = box.left + box.width / 2 + 18, oy = box.top + box.height / 2 - 16; // ouverture du cotillon
    const colors = ['#4FB3E6', '#FFC83D', '#FF7AA2', '#4ADE80', '#FB923C', '#EAF2F8'];
    const layer = document.createElement('div');
    layer.className = 'confetti-layer';
    layer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 70; i++) {
      const a = (-150 + Math.random() * 130) * Math.PI / 180, v = 0.6 + Math.random() * 0.9;
      const piece = document.createElement('span');
      piece.className = 'confetto';
      const w = 5 + Math.random() * 5, h = Math.random() < 0.25 ? w : 8 + Math.random() * 8;
      piece.style.cssText =
        `left:${ox}px;top:${oy}px;--dx:${Math.cos(a) * v * 260}px;--up:${Math.min(-20, Math.sin(a) * v * 160)}px;` +
        `--down:${220 + Math.random() * 260}px;--rot:${(Math.random() - 0.5) * 1440}deg;` +
        `--dur:${1.5 + Math.random() * 0.5}s;--delay:${0.14 + Math.random() * 0.12}s`;
      const inner = document.createElement('i');
      inner.style.cssText = `width:${w}px;height:${h}px;background:${colors[(Math.random() * colors.length) | 0]};` +
        (w === h ? 'border-radius:50%;' : '');
      piece.appendChild(inner);
      layer.appendChild(piece);
    }
    document.body.appendChild(layer);
    setTimeout(() => layer.remove(), 2600);
  }

  // ---------- Appairage par QR (ADR 0005) ----------
  const QR_LIFETIME_MS = 2 * 60 * 1000;
  let qrExpires = 0;
  let retryTimer = null;

  function newToken() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    let s = '';
    for (const x of b) s += String.fromCharCode(x);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function drawQr(text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const c = $('qr');
    const quiet = 4; // marge blanche exigée par la norme QR
    if (direct) { c.width = c.height = 6 * (n + 2 * quiet); c.style.width = c.style.height = c.width + 24 + 'px'; } // QR plus dense : carrés nets de 6 px
    const scale = Math.floor(c.width / (n + 2 * quiet));
    const off = Math.floor((c.width - scale * n) / 2);
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#0F1B2D';
    for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) {
      if (qr.isDark(r, col)) g.fillRect(off + col * scale, off + r * scale, scale, scale);
    }
  }

  function qrStatus(msg) {
    const e = $('qr-status');
    e.textContent = msg || '';
    e.hidden = !msg;
  }

  // ---------- Lien direct (ADR 0009, protocol/qr-format.md v2) ----------
  // Page ouverte par une adresse sécurisée (HTTPS) : elle ne peut pas joindre le serveur du téléphone, et c'est
  // voulu. Le QR contient de quoi ouvrir un canal WebRTC où chacun vérifie l'identité de l'autre.
  const direct = window.isSecureContext;
  const hex = (a) => Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
  const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const b64 = (a) => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sha256 = async (a) => new Uint8Array(await crypto.subtle.digest('SHA-256', a));
  const ascii = (s) => new TextEncoder().encode(s);

  // Même gabarit que DirectIdentity.kt.
  const CERT_HEAD = '3081ca3081b0020101300a06082a8648ce3d0403023011310f300d06035504030c067265666c6574' +
    '301e170d3230303130313030303030305a170d3439313233313233353935395a3011310f300d06035504030c067265666c6574' +
    '3059301306072a8648ce3d020106082a8648ce3d030107034200';
  const CERT_TAIL = '300a06082a8648ce3d0403020309003006020101020101';

  // Clé jetable du téléphone, et tout ce que les deux côtés en déduisent.
  async function phoneIdentity() {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const key = unb64(jwk.d);
    const cert = unhex(CERT_HEAD + '04' + hex(unb64(jwk.x)) + hex(unb64(jwk.y)) + CERT_TAIL);
    const h = hex(await sha256(new Uint8Array([...ascii('reflet-ice'), ...key])));
    return {
      key, fingerprint: hex(await sha256(cert)).toUpperCase().match(/../g).join(':'),
      ufrag: h.slice(0, 8), pwd: h.slice(8, 40), port: 40000 + parseInt(h.slice(40, 44), 16) % 20000, name: h.slice(44, 64) + '.local',
    };
  }

  // Adresse du PC pour le QR : nom local masqué par le navigateur, ou IPv4.
  function ownAddress(sdp) {
    for (const m of sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)) {
      const port = [m[2] >> 8, m[2] & 255];
      if (/^[0-9a-f-]{36}\.local$/i.test(m[1])) return [16, ...unhex(m[1].slice(0, 36).replace(/-/g, '')), ...port];
      if (/^\d+\.\d+\.\d+\.\d+$/.test(m[1])) return [4, ...m[1].split('.').map(Number), ...port];
    }
    throw new Error('aucune adresse locale');
  }

  // Prépare un lien : renvoie le texte du QR et un objet qui s'utilise comme un WebSocket.
  async function prepareDirect() {
    const phone = await phoneIdentity();
    const link = new RTCPeerConnection({ iceServers: [] });
    const ch = link.createDataChannel('signal', { negotiated: true, id: 0 });
    let keep = null;
    const sock = {
      readyState: WebSocket.CONNECTING,
      send: (t) => ch.send(t),
      close() {
        if (sock.readyState === WebSocket.CLOSED) return;
        sock.readyState = WebSocket.CLOSED;
        clearInterval(keep);
        setTimeout(() => link.close(), 200); // laisse partir « bye »
      },
    };
    const lost = () => {
      if (sock.readyState !== WebSocket.OPEN) return;
      sock.close();
      if (sock.onclose) sock.onclose();
    };
    ch.onopen = () => { if (sock.readyState === WebSocket.CONNECTING) { sock.readyState = WebSocket.OPEN; clearInterval(keep); } };
    ch.onclose = lost;
    ch.onmessage = (ev) => { if (sock.onmessage && sock.readyState === WebSocket.OPEN) sock.onmessage(ev); };
    // Avant le scan, « failed » n'est qu'une attente : seul un lien déjà ouvert peut être perdu.
    link.onconnectionstatechange = () => { if (link.connectionState === 'failed' || link.connectionState === 'closed') lost(); };
    try {
      await link.setLocalDescription(await link.createOffer());
      if (link.iceGatheringState !== 'complete') await new Promise((ok) => {
        link.addEventListener('icegatheringstatechange', () => { if (link.iceGatheringState === 'complete') ok(); });
        setTimeout(ok, 3000);
      });
      const sdp = link.localDescription.sdp;
      const ufrag = ascii(/^a=ice-ufrag:(\S+)/m.exec(sdp)[1]), pwd = ascii(/^a=ice-pwd:(\S+)/m.exec(sdp)[1]);
      const print = unhex(/^a=fingerprint:sha-256 (\S+)/im.exec(sdp)[1].replace(/:/g, ''));
      const data = new Uint8Array([...phone.key, ...print, ufrag.length, ...ufrag, pwd.length, ...pwd, ...ownAddress(sdp)]);
      await link.setRemoteDescription({ type: 'answer', sdp: [
        'v=0', 'o=- 1 1 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0',
        'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', 'a=mid:0',
        'a=ice-ufrag:' + phone.ufrag, 'a=ice-pwd:' + phone.pwd, 'a=fingerprint:sha-256 ' + phone.fingerprint,
        'a=setup:active', 'a=sctp-port:5000', 'a=max-message-size:65536', ''].join('\r\n') });
      // Le PC cherche aussi le téléphone (son pare-feu laisse alors passer la réponse). Firefox abandonne après
      // 5 s sans adresse à essayer : on lui en donne une qui n'existe pas (192.0.2.0/24, réservée à la documentation).
      const firefox = 'mozInnerScreenX' in window;
      let n = 0;
      const look = () => {
        n++;
        const add = (host, port) => link.addIceCandidate({ candidate: `candidate:${n} 1 udp ${2122260223 - n} ${host} ${port} typ host`, sdpMid: '0', sdpMLineIndex: 0 }).catch(() => {});
        add(phone.name, phone.port);
        if (firefox) add('192.0.2.' + (n % 250 + 1), 9);
      };
      look();
      keep = setInterval(look, 2000);
      return { sock, text: 'reflet://pair?v=2&d=' + b64(data) };
    } catch (e) {
      link.close();
      throw e;
    }
  }

  function scheduleRetry(ms) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(renewQr, ms);
  }

  // Nouveau jeton = nouveau QR et nouvelle connexion d'attente.
  function renewQr() {
    if (sessionStarted) return;
    clearTimeout(retryTimer);
    const old = waitWs;
    waitWs = null;
    // Lien direct : l'ancien QR reste valable quelques secondes, un scan est peut-être en cours.
    if (old) setTimeout(() => { if (old !== ws) { try { old.close(); } catch (_) {} } }, direct ? 15000 : 0);
    qrExpires = Date.now() + QR_LIFETIME_MS;
    if (direct) {
      prepareDirect().then(({ sock, text }) => {
        if (sessionStarted) { sock.close(); return; }
        listen(sock);
        drawQr(text);
        qrStatus('');
      }).catch(() => {
        qrStatus('Ce navigateur ne peut pas préparer la connexion. Nouvel essai…');
        scheduleRetry(5000);
      });
      return;
    }
    const token = newToken();
    drawQr('reflet://pair?v=1&t=' + token);
    const sock = new WebSocket(wsUrl());
    sock.onopen = () => { qrStatus(''); sock.send(JSON.stringify({ type: 'wait', token })); };
    listen(sock);
  }

  function listen(sock) {
    waitWs = sock;
    sock.onmessage = (ev) => {
      const m = parse(ev);
      if (!m) return;
      onSessionMessage(m, sock).then((handled) => {
        if (handled || m.type !== 'error' || sock !== waitWs) return;
        waitWs = null;
        if (m.reason === 'busy') { qrStatus(REASONS.busy); scheduleRetry(10000); }
        else if (m.reason === 'full') { qrStatus('Trop d\'ordinateurs attendent ce téléphone. Nouvel essai dans quelques secondes…'); scheduleRetry(10000); }
        else scheduleRetry(0); // jeton expiré ou refusé (doublon) : nouveau QR tout de suite
      }).catch(() => end('Impossible d\'afficher l\'écran.'));
    };
    sock.onclose = () => {
      if (sock === ws) { onSessionClose(sock); return; }
      if (sock !== waitWs) return; // fermeture voulue (renouvellement)
      waitWs = null;
      qrStatus('Téléphone injoignable. Vérifiez que Reflet partage toujours l\'écran. Nouvel essai…');
      scheduleRetry(3000);
    };
  }

  setInterval(() => {
    if (sessionStarted) return;
    const left = Math.max(0, qrExpires - Date.now());
    if (left === 0) renewQr();
    const s = Math.ceil(left / 1000);
    $('qr-left').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }, 500);

  // ---------- Code de secours (ADR 0004) ----------

  function codeError(msg) {
    const e = $('code-error');
    e.textContent = msg;
    e.hidden = false;
    $('connect').disabled = false;
    $('connect').textContent = 'Afficher l\'écran';
  }

  $('code-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('code').value.replace(/\s+/g, '');
    if (!/^[0-9]{6}$/.test(code)) { codeError('Le code contient 6 chiffres.'); return; }
    $('code-error').hidden = true;
    $('connect').disabled = true;
    closing = false;
    const sock = new WebSocket(wsUrl());
    codeWs = sock;
    sock.onopen = () => sock.send(JSON.stringify({ type: 'hello', code }));
    sock.onmessage = (ev) => {
      const m = parse(ev);
      if (!m) return;
      onSessionMessage(m, sock).then((handled) => {
        if (handled) return;
        if (m.type === 'pending') $('connect').textContent = 'Acceptez la connexion sur le téléphone…';
        else if (m.type === 'error') { codeWs = null; codeError(REASONS[m.reason] || 'Connexion refusée.'); try { sock.close(); } catch (_) {} }
      }).catch(() => end('Impossible d\'afficher l\'écran.'));
    };
    sock.onclose = () => {
      if (sock === ws) { onSessionClose(sock); return; }
      if (sock === codeWs) { codeWs = null; codeError('Connexion au téléphone impossible.'); }
    };
  });

  $('use-code').addEventListener('click', () => {
    $('pair-qr').hidden = true; $('pair-code').hidden = false; $('code').focus();
  });
  $('use-qr').addEventListener('click', () => {
    $('pair-code').hidden = true; $('pair-qr').hidden = false;
  });

  // ---------- Commandes pendant le partage ----------

  $('fullscreen').addEventListener('click', () => {
    const el = $('screen-live');
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.pictureInPictureElement) { document.exitPictureInPicture().then(() => el.requestFullscreen()).catch(() => {}); }
    else if (el.requestFullscreen) el.requestFullscreen();
  });
  document.addEventListener('fullscreenchange', () => {
    $('fullscreen-label').textContent = document.fullscreenElement ? 'Quitter le plein écran' : 'Plein écran';
  });
  $('video').addEventListener('resize', () => {
    const v = $('video');
    if (v.videoWidth) showStatus();
  });
  function showStatus() {
    const v = $('video');
    $('status').textContent = control.on
      ? (control.blocked ? (control.app ? 'Contrôle suspendu ici : touchez Retour ou Accueil' : 'Contrôle suspendu ici : touchez Accueil ou utilisez le téléphone') : (noField ? 'Touchez d’abord un champ de texte (mots de passe exclus)' : document.activeElement === $('keys') ? 'Contrôle actif · clavier prêt' : 'Contrôle actif'))
      : 'En direct · ' + (v.videoWidth > v.videoHeight ? 'paysage' : 'portrait');
  }

  // ---------- Contrôle du téléphone (ADR 0007) ----------
  // Seul le téléphone peut activer le contrôle ; la page envoie des actions sur le canal chiffré
  // WebRTC, et le téléphone vérifie chacune d'elles.
  const stage = document.querySelector('.stage');
  let noField = false, ops = [], opsTimer = null;

  function setupControl(channel) {
    channel.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m && m.type === 'typing' && typeof m.ok === 'boolean') { if (noField === m.ok) { noField = !m.ok; showStatus(); } return; }
      if (!m || m.type !== 'state' || typeof m.on !== 'boolean' || typeof m.blocked !== 'boolean' || typeof m.app !== 'boolean') return;
      // Une appli seule est affichée : « Accueil » y ramène, « Applis récentes » n'a pas de sens.
      const home = document.querySelector('#nav [data-key=home]');
      document.querySelector('#nav [data-key=recents]').hidden = m.app;
      home.title = m.app ? "Revenir à l'appli" : 'Accueil';
      home.setAttribute('aria-label', home.title);
      control.app = m.app;
      setControl(m.on, m.blocked);
    };
    channel.onclose = () => setControl(false, false);
    control.channel = channel;
  }

  function setControl(on, blocked) {
    control.on = on; control.blocked = blocked;
    if (!on) press = null;
    stage.classList.toggle('control', on);
    stage.classList.toggle('blocked', on && blocked);
    $('nav').hidden = !on;
    const first = $('keys').hidden;
    $('keys').hidden = !on;
    if (!on) { noField = false; ops = []; $('keys').value = ''; }
    else if (first && document.activeElement === document.body) $('keys').focus({ preventScroll: true });
    showStatus();
  }

  function act(m) {
    if (control.on && control.channel && control.channel.readyState === 'open') control.channel.send(JSON.stringify(m));
  }

  // Position dans l'image du téléphone (0 à 1), sans les bandes noires. null = en dehors.
  function locate(ev, clamp) {
    const v = $('video'), r = v.getBoundingClientRect();
    if (!v.videoWidth) return null;
    const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const w = v.videoWidth * k, h = v.videoHeight * k;
    let x = (ev.clientX - r.left - (r.width - w) / 2) / w, y = (ev.clientY - r.top - (r.height - h) / 2) / h;
    if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
    x = Math.min(1, Math.max(0, x)); y = Math.min(1, Math.max(0, y));
    return [+x.toFixed(4), +y.toFixed(4)];
  }

  function showTouch(ev) {
    const d = document.createElement('span'), r = stage.getBoundingClientRect();
    d.className = 'touch';
    d.style.left = (ev.clientX - r.left) + 'px'; d.style.top = (ev.clientY - r.top) + 'px';
    stage.appendChild(d);
    setTimeout(() => d.remove(), 460);
  }

  let press = null;
  stage.addEventListener('pointerdown', (ev) => {
    if (!control.on || ev.button !== 0) return;
    const p = locate(ev);
    if (!p) return;
    ev.preventDefault();
    noField = false;
    keys.focus({ preventScroll: true });
    showStatus();
    stage.setPointerCapture(ev.pointerId);
    showTouch(ev);
    press = { t: performance.now(), cx: ev.clientX, cy: ev.clientY, points: [p], moved: false, held: false };
    const mine = press;
    press.timer = setTimeout(() => {
      if (press === mine && !mine.moved) { mine.held = true; act({ type: 'hold', x: p[0], y: p[1] }); }
    }, 500);
  });
  stage.addEventListener('pointermove', (ev) => {
    if (!press || press.held) return;
    if (!press.moved && Math.hypot(ev.clientX - press.cx, ev.clientY - press.cy) < 6) return;
    press.moved = true;
    press.points.push(locate(ev, true));
  });
  stage.addEventListener('pointerup', (ev) => {
    if (!press) return;
    const p = press; press = null;
    clearTimeout(p.timer);
    if (p.held) return;
    if (!p.moved) { act({ type: 'tap', x: p.points[0][0], y: p.points[0][1] }); return; }
    p.points.push(locate(ev, true));
    // 32 points au plus, répartis sur le trajet (début et fin compris).
    const n = Math.min(32, p.points.length), last = p.points.length - 1;
    const points = Array.from({ length: n }, (_, i) => p.points[Math.round(i * last / (n - 1))]);
    act({ type: 'swipe', points, ms: Math.round(Math.min(3000, Math.max(50, performance.now() - p.t))) });
  });
  stage.addEventListener('pointercancel', () => { if (press) clearTimeout(press.timer); press = null; });
  stage.addEventListener('contextmenu', (ev) => { if (control.on) { ev.preventDefault(); act({ type: 'key', key: 'back' }); } });

  // Molette : petits glissements, regroupés pour ne pas saturer le téléphone.
  let wheel = 0, wheelAt = null, wheelTimer = null;
  stage.addEventListener('wheel', (ev) => {
    if (!control.on) return;
    ev.preventDefault();
    const p = locate(ev);
    if (!p) return;
    wheel += ev.deltaMode === 1 ? ev.deltaY * 30 : ev.deltaY; wheelAt = p;
    if (wheelTimer) return;
    wheelTimer = setTimeout(() => {
      wheelTimer = null;
      const d = Math.max(-0.4, Math.min(0.4, wheel / 700)); wheel = 0;
      if (Math.abs(d) < 0.01) return;
      const y0 = Math.min(0.9, Math.max(0.1, wheelAt[1])), y1 = Math.min(0.95, Math.max(0.05, y0 - d));
      act({ type: 'swipe', points: [[wheelAt[0], +y0.toFixed(4)], [wheelAt[0], +y1.toFixed(4)]], ms: 180 });
    }, 120);
  }, { passive: false });

  // Pendant le contrôle, un clic sur un bouton ne prend pas le curseur du clavier : on peut continuer à écrire,
  // et le texte d'état ne change pas (il déplaçait la barre sous la souris, et le clic se perdait).
  document.addEventListener('mousedown', (ev) => { if (control.on && ev.target.closest('button')) ev.preventDefault(); });

  for (const b of document.querySelectorAll('#nav button')) b.addEventListener('click', () => act({ type: 'key', key: b.dataset.key }));

  // Clavier : un champ invisible reçoit la frappe (accents, touches mortes et collage compris).
  // Les frappes proches sont regroupées pour rester sous la limite de débit du téléphone.
  const EDIT = { Backspace: 'backspace', Delete: 'delete', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'enter' };
  const keys = $('keys');

  function pushOp(op) {
    if (!control.on || control.blocked) return;
    const last = ops[ops.length - 1];
    if (last && op.text && last.text && last.text.length + op.text.length <= 500) last.text += op.text;
    else if (last && op.op && last.op === op.op && last.n < 50) last.n++;
    else ops.push(op);
    if (!opsTimer) sendOps();
  }
  function sendOps() {
    opsTimer = null;
    const o = ops.shift();
    if (!o) return;
    act(o.text ? { type: 'text', text: o.text } : { type: 'edit', op: o.op, n: o.n });
    opsTimer = setTimeout(sendOps, 70);
  }
  function takeText() {
    // Mêmes caractères que ceux acceptés par le téléphone ; 5 000 au plus par collage.
    const t = keys.value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').slice(0, 5000);
    keys.value = '';
    let part = '';
    for (const c of t) { if (part.length + c.length > 500) { pushOp({ text: part }); part = ''; } part += c; }
    if (part) pushOp({ text: part });
  }
  keys.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.ctrlKey || ev.altKey || ev.metaKey || !Object.hasOwn(EDIT, ev.key)) return;
    ev.preventDefault();
    pushOp({ op: EDIT[ev.key], n: 1 });
  });
  keys.addEventListener('input', (ev) => { if (!ev.isComposing) takeText(); });
  keys.addEventListener('compositionend', () => setTimeout(takeText));
  keys.addEventListener('focus', showStatus);
  keys.addEventListener('blur', showStatus);

  // Fenêtre flottante (Picture-in-Picture). Le bouton reste caché si le navigateur n'a pas cette
  // fonction (Firefox propose son propre bouton sur la vidéo).
  function closePip() {
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
  }
  function resumeVideo() {
    const v = $('video');
    if (sessionStarted && !closing && v.srcObject && v.paused) v.play().catch(() => {});
  }
  if (document.pictureInPictureEnabled && $('video').requestPictureInPicture) {
    const v = $('video');
    $('pip').hidden = false;
    v.addEventListener('loadedmetadata', () => { $('pip').disabled = false; });
    $('pip').addEventListener('click', async () => {
      if (document.pictureInPictureElement) { closePip(); return; }
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        await v.requestPictureInPicture();
      } catch (_) {
        $('status').textContent = 'Fenêtre flottante indisponible. Réessayez.';
      }
    });
    v.addEventListener('enterpictureinpicture', () => { $('pip-label').textContent = 'Fermer la fenêtre flottante'; });
    v.addEventListener('leavepictureinpicture', () => {
      $('pip-label').textContent = 'Fenêtre flottante';
      setTimeout(resumeVideo, 0); // fermer la fenêtre met la vidéo en pause : on reprend le direct
    });
    v.addEventListener('pause', () => setTimeout(resumeVideo, 0));
  }
  $('disconnect').addEventListener('click', () => end('Vous avez arrêté le partage. Au revoir !'));
  $('reload').addEventListener('click', () => location.reload());
  window.addEventListener('beforeunload', () => send({ type: 'bye' }));

  if (direct) $('use-code').hidden = true; // le code passe par le serveur du téléphone, non sécurisé
  renewQr();
})();
