/* Flow — Dollhouse Deviants Tuned Custom Cast Web Receiver (CAF v3) */
(function () {
  "use strict";

  const FLOW_NAMESPACE = "urn:x-cast:com.dollhousedeviants.flow";

  const els = {
    body: document.body,
    badgePlayback: document.getElementById("badge-playback"),
    badgeShuffle: document.getElementById("badge-shuffle"),
    badgeRepeat: document.getElementById("badge-repeat"),
    artworkFrame: document.getElementById("artwork-frame"),
    artworkImg: document.getElementById("artwork-img"),
    metaKind: document.getElementById("meta-kind"),
    metaTitle: document.getElementById("meta-title"),
    metaArtist: document.getElementById("meta-artist"),
    metaAlbum: document.getElementById("meta-album"),
    progressTrack: document.getElementById("progress-track"),
    progressFill: document.getElementById("progress-fill"),
    timeCurrent: document.getElementById("time-current"),
    timeDuration: document.getElementById("time-duration"),
    queuePanel: document.getElementById("queue-panel"),
    queueCounter: document.getElementById("queue-counter"),
    queueList: document.getElementById("queue-list"),
  };

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
    const total = Math.floor(seconds);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (n) => (n < 10 ? "0" + n : String(n));
    return hrs > 0 ? hrs + ":" + pad(mins) + ":" + pad(secs) : mins + ":" + pad(secs);
  }

  function setArtwork(url) {
    if (!url) {
      els.artworkFrame.setAttribute("data-has-art", "false");
      els.artworkImg.removeAttribute("src");
      return;
    }
    els.artworkImg.onerror = function () {
      els.artworkFrame.setAttribute("data-has-art", "false");
    };
    els.artworkImg.onload = function () {
      els.artworkFrame.setAttribute("data-has-art", "true");
    };
    els.artworkImg.src = url;
  }

  function renderMediaInfo(media) {
    if (!media) return;
    const contentType = String(media.contentType || "").toLowerCase();
    const meta = media.metadata || {};
    const isVideo =
      contentType.startsWith("video/") ||
      (meta.metadataType === 0 && !contentType.startsWith("audio/"));

    els.body.setAttribute("data-media-kind", isVideo ? "video" : "audio");
    els.metaKind.textContent = isVideo ? "VIDEO" : "AUDIO";
    els.metaTitle.textContent = meta.title || "Untitled Track";
    els.metaArtist.textContent = meta.artist || meta.subtitle || "Unknown Artist";
    els.metaAlbum.textContent = meta.albumName || "";
    const artUrl = Array.isArray(meta.images) && meta.images[0] ? meta.images[0].url : null;
    setArtwork(artUrl);
  }

  function renderProgress(currentTime, duration) {
    const cur = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    const dur = Number.isFinite(duration) ? Math.max(0, duration) : 0;
    const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    els.progressFill.style.width = pct.toFixed(1) + "%";
    els.progressTrack.setAttribute("aria-valuenow", String(Math.round(pct)));
    els.timeCurrent.textContent = formatTime(cur);
    els.timeDuration.textContent = formatTime(dur);
  }

  function renderCustomState(data) {
    if (!data || data.type !== "FLOW_STATE") return;

    const shuffleOn = Boolean(data.shuffle);
    els.badgeShuffle.textContent = shuffleOn ? "Shuffle: On" : "Shuffle: Off";
    els.badgeShuffle.setAttribute("data-active", String(shuffleOn));

    const repeat = String(data.repeatMode || "none").toLowerCase();
    const repeatLabel =
      repeat === "one" ? "Repeat: One" : repeat === "all" ? "Repeat: All" : "Repeat: Off";
    els.badgeRepeat.textContent = repeatLabel;
    els.badgeRepeat.setAttribute("data-active", String(repeat !== "none"));

    if (data.mediaKind === "video" || data.mediaKind === "audio") {
      els.body.setAttribute("data-media-kind", data.mediaKind);
    }

    const items = Array.isArray(data.queuePreview) ? data.queuePreview : [];
    // Anti-generic: render current title/artist/artwork from FLOW_STATE even
    // before/independent of LOAD metadata, so TV never shows bare app name.
    const current = items.find(function (i) { return i.isCurrent; }) || items[0];
    if (current) {
      if (current.title) els.metaTitle.textContent = current.title;
      if (current.artist) els.metaArtist.textContent = current.artist;
      if (current.artworkUrl) setArtwork(current.artworkUrl);
      els.metaKind.textContent = data.mediaKind === "video" ? "VIDEO" : "AUDIO";
    }
    // Up Next means what's AFTER the current track — never the playing item.
    const upNext = items.filter(function (i) { return !i.isCurrent; });
    if (upNext.length === 0) {
      els.queuePanel.hidden = true;
      return;
    }

    els.queuePanel.hidden = false;
    const total = Number(data.queueTotal) || items.length;
    const idx = Number(data.queueIndex) || 0;
    els.queueCounter.textContent = "Track " + (idx + 1) + " of " + total;

    els.queueList.innerHTML = "";
    upNext.slice(0, 6).forEach(function (item) {
      const li = document.createElement("li");
      li.className = "queue-item";
      li.setAttribute("data-current", String(Boolean(item.isCurrent)));

      const title = document.createElement("span");
      title.className = "queue-item-title";
      title.textContent = item.title || "Untitled Track";

      const artist = document.createElement("span");
      artist.className = "queue-item-artist";
      artist.textContent = item.artist || "Unknown Artist";

      li.appendChild(title);
      li.appendChild(artist);
      els.queueList.appendChild(li);
    });
  }

  if (typeof cast === "undefined" || !cast.framework) {
    els.badgePlayback.textContent = "PREVIEW";
    return;
  }

  const context = cast.framework.CastReceiverContext.getInstance();
  const playerManager = context.getPlayerManager();

  playerManager.addEventListener(cast.framework.events.EventType.LOAD_START, function () {
    els.badgePlayback.textContent = "LOADING";
    els.body.setAttribute("data-playback-state", "LOADING");
    renderMediaInfo(playerManager.getMediaInformation());
  });

  playerManager.addEventListener(cast.framework.events.EventType.ERROR, function (event) {
    els.badgePlayback.textContent = "ERROR";
    els.body.setAttribute("data-playback-state", "ERROR");
    renderMediaInfo(playerManager.getMediaInformation());
    if (event && (event.detailedErrorCode || event.error)) {
      var detail = event.error ? (event.error.message || event.error.reason || "") : "";
      els.metaAlbum.textContent =
        "Playback error " + (event.detailedErrorCode || "") + (detail ? " — " + detail : "");
      try { console.error("FLOW_CAST_ERROR", JSON.stringify(event)); } catch (e) {}
    }
  });

  playerManager.addEventListener(cast.framework.events.EventType.MEDIA_STATUS, function () {
    const state = playerManager.getPlayerState();
    els.badgePlayback.textContent = state || "READY";
    els.body.setAttribute("data-playback-state", state || "READY");
    renderMediaInfo(playerManager.getMediaInformation());
    renderProgress(playerManager.getCurrentTimeSec(), playerManager.getDurationSec());
  });

  playerManager.addEventListener(cast.framework.events.EventType.TIME_UPDATE, function () {
    renderProgress(playerManager.getCurrentTimeSec(), playerManager.getDurationSec());
  });

  context.addCustomMessageListener(FLOW_NAMESPACE, function (event) {
    const payload = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
    renderCustomState(payload);
  });

  const options = new cast.framework.CastReceiverOptions();
  options.customNamespaces = {};
  options.customNamespaces[FLOW_NAMESPACE] = cast.framework.system.MessageType.JSON;
  options.disableIdleTimeout = false;

  context.start(options);
})();
