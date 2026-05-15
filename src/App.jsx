import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Upload, ExternalLink, Scissors, MessageSquare, Clock, Mic, Eye } from 'lucide-react';
import './App.css';

// ─── Backend URL ────────────────────────────────────────────────────────────
const API_BASE = 'http://localhost:8000';

// ─── Helpers ─────────────────────────────────────────────────────────────────
function formatTime(secs) {
  if (!secs || isNaN(secs)) return '00:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Parse "[42.3s]" timestamps in LLM answers into clickable buttons
function parseAnswer(text, onSeek) {
  const parts = text.split(/(\[\d+\.?\d*s\])/g);
  return parts.map((part, i) => {
    const match = part.match(/\[(\d+\.?\d*)s\]/);
    if (match) {
      const secs = parseFloat(match[1]);
      return (
        <button key={i} className="timestamp-btn" onClick={() => onSeek(secs)}>
          <Clock size={9} style={{ marginRight: 2 }} />
          {formatTime(secs)}
        </button>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

// ─── Component ───────────────────────────────────────────────────────────────
export default function App() {
  // Video
  const [videoUrl, setVideoUrl] = useState(null);
  const [isYoutube, setIsYoutube] = useState(false);
  const [ytId, setYtId] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const videoRef = useRef(null);
  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);

  // Backend state
  const [videoId, setVideoId] = useState(null);
  const [topics, setTopics] = useState([]);
  const [hasAudio, setHasAudio] = useState(null);
  const [analysisMethod, setAnalysisMethod] = useState(null);
  const [processing, setProcessing] = useState(false);

  // Session switcher
  const [sessionVideos, setSessionVideos] = useState([]);
  const [showSwitcher, setShowSwitcher] = useState(false);

  // Chat
  const [chatMessages, setChatMessages] = useState([
    { role: 'bot', text: 'Drop a video file or paste a YouTube link to begin.' }
  ]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // Link input (separate from chat)
  const [linkInput, setLinkInput] = useState('');

  // Clip export
  const [clipInput, setClipInput] = useState('');
  const [clipLoading, setClipLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('chat');

  // Extension detection
  const isExtension =
    window.location.protocol === 'chrome-extension:' ||
    window.location.protocol === 'moz-extension:';

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatMessages]);

  // ── YouTube ID extractor ──────────────────────────────────────────────────
  const extractYoutubeId = (url) => {
    const re = /(?:youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/)|youtu\.be\/)([^"&?/\s]{11})/;
    const m = url.match(re);
    return m ? m[1] : null;
  };

  // ── Seek video to a timestamp ─────────────────────────────────────────────
  const seekTo = useCallback((secs) => {
    if (videoRef.current) {
      videoRef.current.currentTime = secs;
      videoRef.current.play().catch(() => {});
    }
  }, []);

  // ── Fetch session video list from GET /videos ─────────────────────────────
  const fetchSessionVideos = async () => {
    try {
      const res = await fetch(`${API_BASE}/videos`);
      const data = await res.json();
      setSessionVideos(data.videos || []);
    } catch (_) {}
  };

  // ── Switch to a previously processed video ────────────────────────────────
  const switchToVideo = (vid) => {
    setVideoId(vid.video_id);
    setTopics(vid.topics || []);
    setShowSwitcher(false);
    setChatMessages(prev => [...prev, {
      role: 'bot',
      text: `Switched to: ${vid.video_id} — ask me anything about it.`
    }]);
  };

  // ── Send file to backend POST /process-video ──────────────────────────────
  const handleFileLoad = async (file) => {
    const localUrl = URL.createObjectURL(file);
    setVideoUrl(localUrl);
    setIsYoutube(false);
    setTopics([]);
    setVideoId(null);
    setHasAudio(null);
    setProcessing(true);

    setChatMessages(prev => [...prev, {
      role: 'bot',
      text: `📂 ${file.name} — uploading and transcribing, this may take a minute...`
    }]);

    const formData = new FormData();
    formData.append('file', file); // key MUST be exactly "file"

    try {
      const res = await fetch(`${API_BASE}/process-video`, {
        method: 'POST',
        body: formData  // do NOT set Content-Type header manually
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.detail || 'Processing failed');
      }

      setVideoId(data.video_id);
      setTopics(data.topics || []);
      setHasAudio(data.has_audio);
      setAnalysisMethod(data.analysis_method);
      fetchSessionVideos(); // refresh session list after every new upload

      const method = data.analysis_method === 'whisper' ? '🎤 Whisper' : '👁 Visual (LLaVA)';
      setChatMessages(prev => [...prev, {
        role: 'bot',
        text: `✓ Ready. ${data.segment_count} segments indexed via ${method}. Ask me anything about the video.`
      }]);
    } catch (err) {
      const msg = err.message || 'Unknown error';
      const display = msg.includes('Ollama') ? msg : `Error: ${msg}`;
      setChatMessages(prev => [...prev, { role: 'bot', text: display }]);
    } finally {
      setProcessing(false);
    }
  };

  // ── Drag and drop ─────────────────────────────────────────────────────────
  const handleDrop = (e) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('video/')) {
      handleFileLoad(file);
    }
  };

  // ── File input onChange ───────────────────────────────────────────────────
  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) handleFileLoad(file);
    e.target.value = '';
  };

  // ── YouTube link submission ───────────────────────────────────────────────
  const handleLinkSubmit = (e) => {
    if (e.key !== 'Enter' || !linkInput.trim()) return;
    const val = linkInput.trim();
    const id = extractYoutubeId(val);

    if (id) {
      setYtId(id);
      setIsYoutube(true);
      setVideoId(null);
      setTopics([]);
      setHasAudio(null);

      if (!isExtension) {
        setVideoUrl(`https://www.youtube.com/embed/${id}?autoplay=1&rel=0`);
      } else {
        setVideoUrl('extension-mode');
      }

      setChatMessages(prev => [...prev, {
        role: 'bot',
        text: '⚠️ YouTube videos are displayed only — the backend transcription works on uploaded local files. Upload the video file for full chat/clip features.'
      }]);
    } else {
      setChatMessages(prev => [...prev, {
        role: 'bot',
        text: 'Invalid YouTube link. Try: https://youtube.com/watch?v=...'
      }]);
    }
    setLinkInput('');
  };

  // ── Chat: GET /chat?question=...&video_id=... ─────────────────────────────
  const sendChat = async () => {
    const q = chatInput.trim();
    if (!q || chatLoading) return;

    if (!videoId) {
      setChatMessages(prev => [...prev, {
        role: 'bot',
        text: 'Please upload a local video file first so the backend can analyse it.'
      }]);
      return;
    }

    setChatMessages(prev => [...prev, { role: 'user', text: q }]);
    setChatInput('');
    setChatLoading(true);

    try {
      const url = `${API_BASE}/chat?question=${encodeURIComponent(q)}&video_id=${encodeURIComponent(videoId)}`;
      const res = await fetch(url); // GET — no body
      const data = await res.json();

      if (!res.ok) throw new Error(data.detail || 'Chat error');

      setChatMessages(prev => [...prev, {
        role: 'bot',
        text: data.answer,
        isAnswer: true
      }]);
    } catch (err) {
      const msg = err.message || 'Unknown error';
      const display = msg.includes('Ollama')
        ? 'Ollama is not running. Start it with: ollama run llama3.2:1b'
        : `Error: ${msg}`;
      setChatMessages(prev => [...prev, { role: 'bot', text: display }]);
    } finally {
      setChatLoading(false);
    }
  };

  const handleChatKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChat();
    }
  };

  // ── Clip export: POST /clip → GET /clip/download/{filename} ──────────────
  const handleClip = async () => {
    const desc = clipInput.trim();
    if (!desc || clipLoading) return;

    if (!videoId) {
      alert('Upload a video first before exporting clips.');
      return;
    }

    setClipLoading(true);

    try {
      const res = await fetch(`${API_BASE}/clip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_id: videoId, description: desc })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Clip failed');

      // clip_path is like "data/clips/clip_1777968407.mp4"
      const filename = data.clip_path.split('/').pop();
      const downloadUrl = `${API_BASE}/clip/download/${filename}`;

      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      setChatMessages(prev => [...prev, {
        role: 'bot',
        text: `✂️ Clip exported: ${formatTime(data.start)} → ${formatTime(data.end)}`
      }]);
      setClipInput('');
    } catch (err) {
      alert(`Clip failed: ${err.message}`);
    } finally {
      setClipLoading(false);
    }
  };

  const handleClipKey = (e) => {
    if (e.key === 'Enter') handleClip();
  };

  // ── Topic scrubber: click to seek ─────────────────────────────────────────
  const handleTopicClick = (start) => {
    seekTo(start);
    setActiveTab('chat');
  };

  // ── Progress bar: click to seek ───────────────────────────────────────────
  const progressBarRef = useRef(null);
  const handleProgressClick = (e) => {
    if (!videoRef.current || !duration) return;
    const rect = progressBarRef.current.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    seekTo(pct * duration);
  };

  // ── Status label ──────────────────────────────────────────────────────────
  const statusLabel = processing ? 'PROCESSING' : videoId ? 'INDEXED' : 'READY';
  const statusColor = processing ? '#f0a500' : videoId ? '#3fb950' : '#58a6ff';

  return (
    <div
      className="app-root"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      {/* ── HEADER ─────────────────────────────────────────────────────── */}
      <header className="app-header">
        <div className="brand">
          <span className="logo-icon">▶</span>
          <span className="logo-text">VIDEO ANALYST AI</span>
        </div>

        <div className="header-center">
          <div className="link-input-wrap">
            <ExternalLink size={11} className="link-icon" />
            <input
              className="link-input"
              type="text"
              placeholder="Paste YouTube link and press Enter..."
              value={linkInput}
              onChange={(e) => setLinkInput(e.target.value)}
              onKeyDown={handleLinkSubmit}
            />
          </div>
        </div>

        <div className="header-right">

          {/* ── SESSION SWITCHER ───────────────────────────────────────── */}
          {sessionVideos.length > 1 && (
            <div className="switcher-wrap">
              <button
                className="switcher-btn"
                onClick={() => {
                  fetchSessionVideos();
                  setShowSwitcher(v => !v);
                }}
              >
                ⊞ {sessionVideos.length} videos
              </button>

              {showSwitcher && (
                <div className="switcher-dropdown">
                  <div className="switcher-label">SESSION VIDEOS</div>
                  {sessionVideos.map((vid) => (
                    <button
                      key={vid.video_id}
                      className={`switcher-item${vid.video_id === videoId ? ' active' : ''}`}
                      onClick={() => switchToVideo(vid)}
                    >
                      <span className="switcher-name">{vid.video_id}</span>
                      <span className="switcher-fmt">{vid.original_format}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Analysis method badge */}
          {analysisMethod && (
            <div className="method-badge">
              {analysisMethod === 'whisper'
                ? <><Mic size={9} /> Whisper</>
                : <><Eye size={9} /> Visual</>
              }
            </div>
          )}

          {/* Status indicator */}
          <div className="status-pill" style={{ '--dot-color': statusColor }}>
            <span className="status-dot" />
            <span>{statusLabel}</span>
          </div>

          {/* Upload button */}
          <button
            className="upload-btn"
            onClick={() => fileInputRef.current.click()}
            disabled={processing}
          >
            <Upload size={11} />
            <span>SOURCE</span>
          </button>

          <input
            type="file"
            hidden
            ref={fileInputRef}
            accept="video/*"
            onChange={handleFileChange}
          />
        </div>
      </header>

      {/* ── MAIN LAYOUT ────────────────────────────────────────────────── */}
      <div className="main-layout">

        {/* ── LEFT: VIDEO + TIMELINE ──────────────────────────────────── */}
        <section className="panel left-panel">
          <div className="panel-label">Viewport</div>

          {/* Video area */}
          <div className="video-area">
            {!videoUrl ? (
              <div className="drop-zone">
                <Upload size={28} className="drop-icon" />
                <p className="drop-title">Drop any video file here</p>
                <p className="drop-sub">or paste a YouTube link above</p>
                <p className="drop-formats">
                  mp4 · mov · mkv · avi · webm · flv · wmv · m4v · 3gp + more
                </p>
              </div>
            ) : isYoutube ? (
              isExtension ? (
                <div className="yt-ext-mode">
                  <div className="yt-ext-title">YouTube video loaded</div>
                  <button
                    className="yt-open-btn"
                    onClick={() => window.open(`https://www.youtube.com/watch?v=${ytId}`, '_blank')}
                  >
                    Open in YouTube
                  </button>
                  <a
                    href={`https://www.youtube.com/watch?v=${ytId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="yt-fallback-link"
                  >
                    <ExternalLink size={9} /> Open in Tab
                  </a>
                </div>
              ) : (
                <iframe
                  src={videoUrl}
                  title="YouTube Player"
                  className="yt-iframe"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              )
            ) : (
              <>
                {processing && (
                  <div className="processing-overlay">
                    <div className="processing-spinner" />
                    <span>Transcribing with AI…</span>
                  </div>
                )}
                <video
                  ref={videoRef}
                  src={videoUrl}
                  controls
                  className="video-el"
                  onTimeUpdate={(e) => setCurrentTime(e.target.currentTime)}
                  onLoadedMetadata={(e) => setDuration(e.target.duration)}
                />
              </>
            )}
          </div>

          {/* Timeline bar */}
          <div className="timeline-section">
            <div className="timeline-meta">
              <span className="timeline-label">TOPIC SYNC</span>
              <span className="timeline-time">
                {formatTime(currentTime)} / {duration ? formatTime(duration) : '--:--'}
              </span>
            </div>

            {/* Topic scrubber */}
            <div className="scrubber-track">
              {topics.length === 0 ? (
                <div className="scrubber-empty" />
              ) : (
                topics.map((t) => {
                  const totalEnd = topics[topics.length - 1]?.end || 1;
                  const leftPct = (t.start / totalEnd) * 100;
                  const widthPct = ((t.end - t.start) / totalEnd) * 100;
                  const isActive = currentTime >= t.start && currentTime < t.end;
                  return (
                    <div
                      key={t.topic_id}
                      className={`scrubber-seg${isActive ? ' active' : ''}`}
                      title={t.label}
                      onClick={() => handleTopicClick(t.start)}
                      style={{
                        left: `${leftPct}%`,
                        width: `${widthPct}%`,
                        background: t.color,
                        opacity: isActive ? 1 : 0.65
                      }}
                    />
                  );
                })
              )}

              {/* Playhead */}
              {duration > 0 && (
                <div
                  className="scrubber-playhead"
                  style={{ left: `${(currentTime / duration) * 100}%` }}
                />
              )}
            </div>

            {/* Click-to-seek progress bar */}
            <div
              className="progress-bar"
              ref={progressBarRef}
              onClick={handleProgressClick}
            >
              <div
                className="progress-fill"
                style={{ width: duration ? `${(currentTime / duration) * 100}%` : '0%' }}
              />
            </div>

            {/* Topic legend */}
            {topics.length > 0 && (
              <div className="topic-legend">
                {topics.slice(0, 6).map((t) => (
                  <button
                    key={t.topic_id}
                    className="topic-pill"
                    title={t.label}
                    onClick={() => handleTopicClick(t.start)}
                    style={{ borderColor: t.color, color: t.color }}
                  >
                    <span className="topic-dot" style={{ background: t.color }} />
                    {t.label.length > 30 ? t.label.slice(0, 30) + '…' : t.label}
                  </button>
                ))}
                {topics.length > 6 && (
                  <span className="topic-more">+{topics.length - 6} more</span>
                )}
              </div>
            )}
          </div>
        </section>

        {/* ── RIGHT: CHAT + CLIP ─────────────────────────────────────── */}
        <section className="panel right-panel">

          {/* Tab switcher */}
          <div className="tab-bar">
            <button
              className={`tab-btn${activeTab === 'chat' ? ' active' : ''}`}
              onClick={() => setActiveTab('chat')}
            >
              <MessageSquare size={11} />
              Analyst Chat
            </button>
            <button
              className={`tab-btn${activeTab === 'clip' ? ' active' : ''}`}
              onClick={() => setActiveTab('clip')}
            >
              <Scissors size={11} />
              Clip Export
            </button>
          </div>

          {/* ── CHAT TAB ─────────────────────────────────────────────── */}
          {activeTab === 'chat' && (
            <>
              <div className="chat-messages">
                {chatMessages.map((m, i) => (
                  <div key={i} className={`msg msg-${m.role}`}>
                    {m.isAnswer
                      ? <span className="msg-text">{parseAnswer(m.text, seekTo)}</span>
                      : <span className="msg-text">{m.text}</span>
                    }
                  </div>
                ))}
                {chatLoading && (
                  <div className="msg msg-bot">
                    <span className="typing-dots">
                      <span /><span /><span />
                    </span>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              <div className="input-row">
                <input
                  className="chat-input"
                  type="text"
                  placeholder={
                    processing
                      ? 'Transcribing…'
                      : videoId
                      ? 'Ask anything about the video…'
                      : 'Upload a video to start chatting…'
                  }
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={handleChatKey}
                  disabled={processing || chatLoading}
                />
                <button
                  className="send-btn"
                  onClick={sendChat}
                  disabled={processing || chatLoading || !chatInput.trim()}
                >
                  ↑
                </button>
              </div>
            </>
          )}

          {/* ── CLIP TAB ─────────────────────────────────────────────── */}
          {activeTab === 'clip' && (
            <div className="clip-panel">
              <p className="clip-description">
                Describe a moment in the video in plain language. The AI will
                find the relevant segment, trim it, and download it as an mp4.
              </p>

              <div className="clip-examples">
                <span className="clip-ex-label">Examples:</span>
                {[
                  'the part about API rate limiting',
                  'when they explained the rollback procedure',
                  'the authentication module introduction'
                ].map((ex) => (
                  <button
                    key={ex}
                    className="clip-ex-btn"
                    onClick={() => setClipInput(ex)}
                  >
                    "{ex}"
                  </button>
                ))}
              </div>

              <div className="clip-input-row">
                <input
                  className="clip-input"
                  type="text"
                  placeholder="Describe the moment to clip…"
                  value={clipInput}
                  onChange={(e) => setClipInput(e.target.value)}
                  onKeyDown={handleClipKey}
                  disabled={clipLoading || !videoId}
                />
                <button
                  className="clip-btn"
                  onClick={handleClip}
                  disabled={clipLoading || !videoId || !clipInput.trim()}
                >
                  {clipLoading ? (
                    <span className="clip-spinner" />
                  ) : (
                    <><Scissors size={12} /> Export</>
                  )}
                </button>
              </div>

              {clipLoading && (
                <p className="clip-status">
                  Locating segment and trimming with FFmpeg…
                </p>
              )}

              {!videoId && (
                <p className="clip-status clip-warn">
                  Upload and process a video first to enable clip export.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}