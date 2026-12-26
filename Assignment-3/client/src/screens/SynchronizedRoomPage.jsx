import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight, Check, Film, Pause, Play, Plus, Send, Settings, Star,
  Subtitles, Users, Volume2, X
} from 'lucide-react';
import { io } from 'socket.io-client';
import { resolveAssetUrl, SOCKET_ORIGIN, timelineAPI } from '../services/api';
import { estimatePlaybackPosition, getPlaybackCorrection } from '../utils/playbackSync';

function formatRoomClock(value) {
  const seconds = Math.max(0, Math.floor(Number(value) || 0));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function RoomButton({ children, onClick, disabled, type = 'button' }) {
  return <button className="btn btn-secondary" type={type} onClick={onClick} disabled={disabled}>{children}</button>;
}

function RoomPoster({ movie }) {
  const image = resolveAssetUrl(movie?.poster || '') || movie?.poster || '';
  return <div className="poster" style={{ backgroundImage: `linear-gradient(180deg,transparent 35%,rgba(0,0,0,.88)),url("${image}")` }}>
    <span className="poster-title">{movie?.title || 'Featured title'}</span>
  </div>;
}

export default function SynchronizedRoomPage({
  movie,
  roomCode,
  user,
  onPositionChange,
  onLeave,
  onAI,
  notify
}) {
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState('chat');
  const [activeRoomTab, setActiveRoomTab] = useState('AI Co-Pilot');
  const [chat, setChat] = useState([]);
  const [participants, setParticipants] = useState([]);
  const [message, setMessage] = useState('');
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [drift, setDrift] = useState(null);
  const [isHost, setIsHost] = useState(false);
  const [muted, setMuted] = useState(false);
  const [roomTimeline, setRoomTimeline] = useState([]);
  const [activeVote, setActiveVote] = useState(null);
  const [hostDisconnected, setHostDisconnected] = useState(false);
  const [activeVariation, setActiveVariation] = useState(null);
  const [activeTrivia, setActiveTrivia] = useState(null);
  const triggeredTriviaIdsRef = useRef(new Set());
  const triggeredVariationIdsRef = useRef(new Set());
  const socketRef = useRef(null);
  const videoRef = useRef(null);
  const pendingPlaybackSnapshotRef = useRef(null);
  const stateVersionRef = useRef(0);
  const serverClockOffsetMsRef = useRef(0);
  const pendingPingRef = useRef(null);
  const latencySampleRef = useRef(null);
  const token = localStorage.getItem('token');

  const applyPlaybackSnapshot = useCallback((snapshot) => {
    if (!snapshot || typeof snapshot !== 'object') return;
    const version = snapshot.stateVersion ?? snapshot.version;
    if (Number.isSafeInteger(version) && version < stateVersionRef.current) return;
    if (Number.isSafeInteger(version)) stateVersionRef.current = version;

    const targetPosition = estimatePlaybackPosition(
      snapshot,
      serverClockOffsetMsRef.current
    );
    if (!Number.isFinite(targetPosition)) return;

    const snapshotIsPlaying = Boolean(snapshot.isPlaying);
    setPosition(targetPosition);
    setPlaying(snapshotIsPlaying);
    onPositionChange?.(targetPosition);

    const video = videoRef.current;
    if (!video || video.readyState < 1) {
      pendingPlaybackSnapshotRef.current = snapshot;
      return;
    }

    pendingPlaybackSnapshotRef.current = null;
    try {
      if (Math.abs(video.currentTime - targetPosition) > 0.05) {
        video.currentTime = targetPosition;
      }
      if (snapshotIsPlaying) {
        video.play().catch(() => notify('The browser blocked synchronized video playback.'));
      } else {
        video.pause();
        video.playbackRate = 1;
      }
    } catch (error) {
      console.warn('Could not apply playback snapshot:', error);
      notify('The latest playback position could not be applied.');
    }
  }, [notify, onPositionChange]);

  useEffect(() => {
    const movieKey = movie?.slug || movie?._id || movie?.id;
    if (movieKey) timelineAPI.getByMovie(movieKey).then(setRoomTimeline).catch(() => setRoomTimeline([]));
  }, [movie]);

  useEffect(() => {
    if (!isHost || !playing || !roomTimeline.length) return;
    const matched = roomTimeline.find(event =>
      String(event.type || '').toLowerCase() === 'trivia' &&
      Number.isFinite(event.timestampSeconds) &&
      Math.abs(event.timestampSeconds - position) <= 1
    );
    if (!matched) return;
    const markerId = matched.sourceId || matched._id || `${matched.timestampSeconds}-${matched.content}`;
    if (triggeredTriviaIdsRef.current.has(markerId)) return;
    triggeredTriviaIdsRef.current.add(markerId);
    socketRef.current?.emit('trigger-trivia', {
      eventId: matched.sourceId || matched._id,
      text: matched.content,
      tsSeconds: matched.timestampSeconds
    });
  }, [isHost, playing, position, roomTimeline]);

  useEffect(() => {
    if (!isHost || !playing || !roomTimeline.length) return;
    const matched = roomTimeline.find(event =>
      String(event.type || '').toLowerCase() === 'variation point' &&
      Number.isFinite(event.timestampSeconds) &&
      Math.abs(event.timestampSeconds - position) <= 1
    );
    if (!matched) return;
    const markerId = matched.sourceId || matched._id || `${matched.timestampSeconds}-${matched.content}`;
    if (triggeredVariationIdsRef.current.has(markerId)) return;
    triggeredVariationIdsRef.current.add(markerId);
    socketRef.current?.emit('room.variation.voteOpen', {
      variationId: matched.sourceId || matched._id,
      question: matched.content || 'Choose a variation',
      durationSeconds: 30
    });
  }, [isHost, playing, position, roomTimeline]);

  useEffect(() => {
    const videoUrl = activeVariation?.videoUrl;
    if (!videoUrl || !videoRef.current) return;
    const video = videoRef.current;
    const resolvedUrl = resolveAssetUrl(videoUrl);
    if (video.getAttribute('src') === resolvedUrl) return;
    const currentPosition = video.currentTime;
    video.pause();
    video.src = resolvedUrl;
    video.load();
    video.addEventListener('loadedmetadata', () => {
      video.currentTime = currentPosition;
      if (playing) video.play().catch(() => {});
    }, { once: true });
  }, [activeVariation?.videoUrl, playing]);

  useEffect(() => {
    if (!roomCode || !token) return undefined;
    const socket = io(SOCKET_ORIGIN, {
      auth: { token },
      transports: ['websocket', 'polling']
    });
    socketRef.current = socket;

    const emitJoin = () => socket.emit('join-room', {
      roomCode,
      user: { name: user?.name || 'Viewer', avatar: user?.avatar, role: 'Viewer' }
    });
    socket.on('connect', emitJoin);
    socket.on('room-join-error', payload => notify(payload?.message || 'Could not join this Watch Space'));
    socket.on('error', payload => notify(payload?.message || 'Watch Space action was rejected'));

    const sendSyncPing = () => {
      if (!socket.connected) return;
      const clientSentAt = performance.now();
      const clientEpochAtSend = Date.now();
      pendingPingRef.current = { clientSentAt, clientEpochAtSend };
      socket.emit('room.sync.ping', { clientSentAt, clientEpochAtSend });
    };
    socket.on('room.sync.pong', payload => {
      const ping = pendingPingRef.current;
      if (!ping || payload?.clientSentAt !== ping.clientSentAt) return;
      const receivedAt = Date.now();
      const rtt = Math.max(0, performance.now() - ping.clientSentAt);
      const serverMidpoint = (payload.serverReceivedAt + payload.serverSentAt) / 2;
      const clientMidpoint = (ping.clientEpochAtSend + receivedAt) / 2;
      if (Number.isFinite(serverMidpoint) && Number.isFinite(clientMidpoint)) {
        serverClockOffsetMsRef.current = serverMidpoint - clientMidpoint;
      }
      latencySampleRef.current = rtt;
    });
    socket.on('connect', sendSyncPing);
    const pingTimer = window.setInterval(sendSyncPing, 5000);

    socket.on('initial-sync-state', state => {
      const snapshot = state?.playbackState || {};
      applyPlaybackSnapshot(snapshot);
      setParticipants(Array.isArray(state?.participants) ? state.participants : []);
      setIsHost(String(state?.host?.userId?._id || state?.host?.userId || '') === String(user?._id || user?.id || ''));
      setActiveVote(state?.activeVariationVote?.active ? state.activeVariationVote : null);
      if (state?.currentVariation?.option) setActiveVariation(state.currentVariation);
      setChat((state?.chatMessages || []).map(item => ({
        name: item.senderName || 'Viewer',
        time: item.timestamp ? new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        text: item.content || ''
      })));
      setHostDisconnected(snapshot.hostConnected === false);
    });

    socket.on('new-chat-message', item => setChat(previous => [
      ...previous,
      {
        name: item.senderName || item.name || item.userName || 'Viewer',
        time: item.timestamp
          ? new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        text: item.content || item.message || item.text || ''
      }
    ]));

    socket.on('room.playback.update', envelope => {
      const payload = envelope?.payload || envelope;
      const isPlaying = typeof payload?.isPlaying === 'boolean'
        ? payload.isPlaying
        : payload?.state === 'play';
      applyPlaybackSnapshot({
        currentTime: payload?.positionSeconds,
        isPlaying,
        serverTimestamp: payload?.serverTimestamp ?? envelope?.ts,
        stateVersion: payload?.stateVersion
      });
    });
    socket.on('playback-command-rejected', payload => {
      applyPlaybackSnapshot(payload?.playbackState);
      notify(payload?.message || 'Playback changed in another client; the latest position was restored.');
    });
    socket.on('sync-heartbeat', heartbeat => {
      const heartbeatVersion = heartbeat?.stateVersion;
      if (
        Number.isSafeInteger(heartbeatVersion) &&
        heartbeatVersion < stateVersionRef.current
      ) return;
      if (Number.isSafeInteger(heartbeatVersion)) stateVersionRef.current = heartbeatVersion;

      const expectedPosition = estimatePlaybackPosition({
        currentTime: heartbeat?.position,
        isPlaying: heartbeat?.isPlaying,
        serverTimestamp: heartbeat?.serverTimestamp
      }, serverClockOffsetMsRef.current);
      const video = videoRef.current;
      if (!Number.isFinite(expectedPosition) || !video) return;

      const measuredDriftMs = Math.round((video.currentTime - expectedPosition) * 1000);
      setDrift(measuredDriftMs);
      if (!isHost && heartbeat?.isPlaying) {
        const correction = getPlaybackCorrection(expectedPosition - video.currentTime);
        if (correction.type === 'seek') {
          video.currentTime = expectedPosition;
        }
        video.playbackRate = correction.playbackRate;
      }
      if (latencySampleRef.current !== null) {
        socket.emit('room.sync.measurement', {
          driftMs: measuredDriftMs,
          latencyMs: latencySampleRef.current
        });
      }
    });
    socket.on('host-disconnected', payload => {
      setHostDisconnected(true);
      applyPlaybackSnapshot(payload?.playbackState || {
        currentTime: videoRef.current?.currentTime || 0,
        isPlaying: false
      });
    });
    socket.on('host-reconnected', payload => {
      setHostDisconnected(false);
      if (payload?.playbackState) applyPlaybackSnapshot(payload.playbackState);
    });
    socket.on('participants-updated', list => setParticipants(Array.isArray(list) ? list : []));
    socket.on('room.variation.voteOpen', envelope => {
      const payload = envelope?.payload || envelope;
      setActiveVote(payload ? { ...payload, active: true } : null);
    });
    socket.on('room.variation.voteClose', () => setActiveVote(null));
    socket.on('room.variation.applied', variation => {
      setActiveVariation(variation || null);
      notify(variation?.option
        ? `Variation applied: ${variation.option}`
        : 'The variation result is unavailable.');
    });
    socket.on('variation-votes-updated', payload => setActiveVote(previous => (
      previous ? { ...previous, votes: payload?.votes || previous.votes } : previous
    )));
    socket.on('vote-rejected', payload => notify(payload?.message || 'Vote could not be recorded'));
    socket.on('room.ai.trivia', envelope => {
      const payload = envelope?.payload || envelope;
      if (!payload?.text) return;
      setActiveTrivia(payload);
      notify(payload.text);
      window.setTimeout(() => setActiveTrivia(previous =>
        previous?.eventId === payload.eventId ? null : previous
      ), 8000);
    });

    return () => {
      window.clearInterval(pingTimer);
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [applyPlaybackSnapshot, notify, roomCode, token, user?.name, user?.avatar, user?._id, user?.id]);

  useEffect(() => {
    if (!isHost || !playing || !videoRef.current) return undefined;
    const heartbeatTimer = window.setInterval(() => {
      const current = videoRef.current?.currentTime;
      if (!Number.isFinite(current)) return;
      socketRef.current?.emit('playback-heartbeat', {
        position: current,
        isPlaying: true,
        stateVersion: stateVersionRef.current,
        clientTimestamp: Date.now() + serverClockOffsetMsRef.current
      });
    }, 1000);
    return () => window.clearInterval(heartbeatTimer);
  }, [isHost, playing, roomCode]);

  const send = () => {
    if (!message.trim()) return;
    socketRef.current?.emit('send-chat-message', {
      body: message.trim(),
      roomCode,
      userName: user?.name || 'Viewer',
      currentTimestamp: position
    });
    setMessage('');
  };

  const issuePlaybackCommand = (state, positionSeconds) => {
    const stateVersion = stateVersionRef.current + 1;
    stateVersionRef.current = stateVersion;
    socketRef.current?.emit('room.playback.update', {
      state,
      positionSeconds,
      stateVersion,
      issuedBy: user?.name
    });
  };

  const togglePlay = () => {
    if (!isHost) {
      notify('Playback is synchronized by the Host.');
      return;
    }
    const nextPlaying = !playing;
    const currentPosition = Number.isFinite(videoRef.current?.currentTime)
      ? videoRef.current.currentTime
      : position;
    setPlaying(nextPlaying);
    setPosition(currentPosition);
    if (videoRef.current) {
      if (nextPlaying) videoRef.current.play().catch(() => notify('Video could not start'));
      else videoRef.current.pause();
    }
    issuePlaybackCommand(nextPlaying ? 'play' : 'pause', currentPosition);
  };

  const seek = nextPosition => {
    if (!isHost) return;
    setPosition(nextPosition);
    if (videoRef.current) videoRef.current.currentTime = nextPosition;
    issuePlaybackCommand('seek', nextPosition);
  };

  const onlineParticipants = participants.filter(person => person.isOnline !== false);

  return <>
    <div className="room-topline">
      <div>
        <span className="eyebrow">LIVE WATCH SPACE</span>
        <h1>{movie?.title || 'The Last Horizon'}</h1>
        <span className="muted">Room code <b className="code-text">{roomCode}</b> · Hosted by {user?.name || 'You'}</span>
      </div>
      <div className="room-live-meta">
        <span className={hostDisconnected ? 'status-pill' : 'live-pill'}><i/>{hostDisconnected ? 'HOST RECONNECTING' : 'LIVE'}</span>
        <span><Users size={15}/> {onlineParticipants.length} watching</span>
        <RoomButton onClick={onLeave}>Leave room <X size={15}/></RoomButton>
      </div>
    </div>
    <div className="watch-layout">
      <div className="watch-main">
        <div className="video-frame">
          <div className="sync-pill">
            <Check size={13}/> {drift === null ? 'WAITING FOR SYNC' : 'SYNC MEASURED'}
            {drift !== null && <b>{drift > 0 ? '+' : ''}{drift} ms drift</b>}
          </div>
          {(activeTrivia || activeVariation) && <div
            style={{
              position: 'absolute',
              left: '18px',
              top: '18px',
              zIndex: 6,
              maxWidth: '420px',
              padding: '10px 12px',
              borderRadius: '10px',
              background: 'rgba(9, 9, 11, 0.92)',
              border: '1px solid rgba(255,255,255,.12)',
              color: '#f8fafc'
            }}
          >
            {activeTrivia && <div><b>Trivia · {formatRoomClock(activeTrivia.tsSeconds || 0)}</b><p>{activeTrivia.text}</p></div>}
            {activeVariation && <div><b>Applied variation:</b> {activeVariation.option || activeVariation.optionId}</div>}
          </div>}
          <div
            className="video-art"
            style={{ backgroundImage: `linear-gradient(0deg,rgba(0,0,0,.8),transparent 50%),url("${movie?.backdrop || movie?.poster || ''}")` }}
          >
            {movie?.videoAssetUrl && <video
              ref={videoRef}
              className="video-source"
              src={resolveAssetUrl(activeVariation?.videoUrl || movie.videoAssetUrl)}
              poster={movie?.backdrop || movie?.poster}
              onLoadedMetadata={event => {
                setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0);
                const pending = pendingPlaybackSnapshotRef.current;
                if (pending) applyPlaybackSnapshot(pending);
              }}
              onCanPlay={() => {
                const pending = pendingPlaybackSnapshotRef.current;
                if (pending) applyPlaybackSnapshot(pending);
              }}
              onTimeUpdate={event => {
                const current = event.currentTarget.currentTime;
                setPosition(current);
                onPositionChange?.(current);
              }}
              onError={() => notify('The configured video asset could not be loaded.')}
            >
              {activeVariation?.subtitleUrl && <track
                key={resolveAssetUrl(activeVariation.subtitleUrl)}
                src={resolveAssetUrl(activeVariation.subtitleUrl)}
                kind="subtitles"
                srcLang={activeVariation.language || 'en'}
                label={activeVariation.option || 'Selected variation'}
                default
              />}
            </video>}
            {!movie?.videoAssetUrl && <div className="video-unavailable">A playable video asset has not been uploaded for this title yet.</div>}
            <div className="video-center">
              <button onClick={togglePlay} disabled={!movie?.videoAssetUrl || !isHost}>
                {playing ? <Pause size={28} fill="currentColor"/> : <Play size={28} fill="currentColor"/>}
              </button>
            </div>
            <div className="video-controls">
              <button onClick={togglePlay} disabled={!movie?.videoAssetUrl || !isHost}>
                {playing ? <Pause size={17}/> : <Play size={17}/>}
              </button>
              <Volume2 size={17}/>
              <span>{formatRoomClock(position)} / {formatRoomClock(duration)}</span>
              <input
                aria-label="Seek video"
                type="range"
                min="0"
                max={duration || 1}
                step="0.1"
                value={Math.min(position, duration || position)}
                disabled={!movie?.videoAssetUrl || !isHost}
                onChange={event => seek(Number(event.target.value))}
              />
              <Subtitles size={18}/>
              <button onClick={() => notify('Player settings')}><Settings size={17}/></button>
            </div>
          </div>
        </div>
        <div className="participant-bar">
          <div className="avatar-stack">
            {onlineParticipants.slice(0, 5).map((person, index) => <span
              key={person.userId || person._id || index}
              className={`avatar avatar-${index}`}
            >{(person.name || 'V').slice(0, 1).toUpperCase()}</span>)}
            {onlineParticipants.length > 5 && <span className="avatar-more">+{onlineParticipants.length - 5}</span>}
          </div>
          <div className="participant-actions">
            <RoomButton onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              if (videoRef.current) videoRef.current.muted = nextMuted;
            }}><Volume2 size={14}/> {muted ? 'Unmute' : 'Mute'}</RoomButton>
            <RoomButton onClick={() => {
              navigator.clipboard?.writeText(roomCode)
                .then(() => notify('Invite code copied'))
                .catch(() => notify(`Invite code: ${roomCode}`));
            }}><Plus size={14}/> Invite</RoomButton>
            <RoomButton onClick={() => {
              const link = `${window.location.origin}/?room=${roomCode}`;
              navigator.clipboard?.writeText(link).then(() => notify('Room link copied')).catch(() => notify(link));
            }}><ArrowRight size={14}/> Share</RoomButton>
          </div>
        </div>
        <div className="room-tabs">
          {['AI Co-Pilot', 'Trivia', 'Polls', 'Scenes', 'More'].map(label => <button
            key={label}
            className={activeRoomTab === label ? 'active' : ''}
            onClick={() => setActiveRoomTab(label)}
          >{label}</button>)}
        </div>
        {activeRoomTab === 'AI Co-Pilot' && <div className="ai-callout">
          <div className="ai-orb"><Star size={20}/></div>
          <div>
            <span className="eyebrow">AI CO-PILOT · JUST NOW</span>
            <p>Ask the AI Co-Pilot a question about the current scene. Answers are grounded in the title timeline.</p>
            <button className="text-action" onClick={onAI}>Show details <ArrowRight size={14}/></button>
          </div>
          <RoomPoster movie={movie}/>
        </div>}
        {activeRoomTab === 'Trivia' && <div className="ai-callout">
          <div className="ai-orb"><Star size={20}/></div>
          <div>
            <span className="eyebrow">AUTHORED TIMELINE TRIVIA</span>
            {roomTimeline.filter(event => String(event.type || '').toLowerCase() === 'trivia').slice(0, 3).map((event, index) => <p key={event._id || event.sourceId || index}>
              {formatRoomClock(event.timestampSeconds || 0)} · {event.content || event.metadata?.description || 'Timeline trivia'}
            </p>)}
            {!roomTimeline.some(event => String(event.type || '').toLowerCase() === 'trivia') && <p>No trivia events are authored for this title yet.</p>}
            <button
              className="text-action"
              disabled={!isHost || !roomTimeline.some(event => String(event.type || '').toLowerCase() === 'trivia')}
              onClick={() => {
                const event = roomTimeline.find(item => String(item.type || '').toLowerCase() === 'trivia');
                if (event) socketRef.current?.emit('trigger-trivia', {
                  eventId: event.sourceId || event._id,
                  text: event.content,
                  tsSeconds: event.timestampSeconds
                });
              }}
            >Broadcast next trivia <ArrowRight size={14}/></button>
          </div>
        </div>}
        {activeRoomTab === 'Polls' && <div className="ai-callout">
          <div className="ai-orb"><Users size={20}/></div>
          <div>
            <span className="eyebrow">GROUP VARIATION VOTE</span>
            {activeVote?.active ? <>
              <p>{activeVote.question || 'Choose an approved variation'}</p>
              <div className="suggestion-row">{(activeVote.options || []).map((option, index) => {
                const label = typeof option === 'string' ? option : (option.label || option.name || option.id);
                const optionId = option.id || label;
                return <button
                  key={option.id || label || index}
                  onClick={() => socketRef.current?.emit('cast-variation-vote', { option: optionId })}
                >{label} · {activeVote.votes?.[optionId] || 0}</button>;
              })}</div>
              {isHost && <div className="suggestion-row">
                <button onClick={() => socketRef.current?.emit('room.variation.voteClose')}>
                  Close and apply winner
                </button>
              </div>}
            </> : <p>No active variation vote. The Host can open a vote from an approved variation point.</p>}
          </div>
        </div>}
        {!['AI Co-Pilot', 'Trivia', 'Polls'].includes(activeRoomTab) && <div className="ai-callout">
          <div className="ai-orb"><Film size={20}/></div>
          <div>
            <span className="eyebrow">SCENE MARKERS</span>
            <p>Explore key moments, character appearances and glossary events in the title timeline.</p>
            <button className="text-action" onClick={onAI}>Open timeline <ArrowRight size={14}/></button>
          </div>
        </div>}
      </div>
      <aside className="chat-panel">
        <div className="chat-tabs">
          <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>Chat</button>
          <button onClick={onAI}>AI Co-Pilot</button>
          <button onClick={() => setTab('participants')}>Participants ({onlineParticipants.length})</button>
        </div>
        {tab === 'participants' ? <div className="chat-list">
          {participants.map((person, index) => <div className="chat-message" key={person.userId || person._id || index}>
            <span className={`avatar avatar-${index % 5}`}>{(person.name || 'V').slice(0, 1)}</span>
            <div><div className="chat-name">{person.name || 'Viewer'}<small>{person.role || 'Viewer'} · {person.isOnline === false ? 'Offline' : 'Online'}</small></div></div>
          </div>)}
        </div> : <div className="chat-list">
          {chat.map((item, index) => <div className="chat-message" key={index}>
            <span className={`avatar avatar-${index % 5}`}>{item.name.slice(0, 1)}</span>
            <div><div className="chat-name">{item.name}<small>{item.time}</small></div><p>{item.text}</p></div>
          </div>)}
        </div>}
        <form className="chat-input" onSubmit={event => { event.preventDefault(); send(); }}>
          <input value={message} onChange={event => setMessage(event.target.value)} placeholder="Type a message..."/>
          <button type="submit"><Send size={17}/></button>
        </form>
      </aside>
    </div>
  </>;
}
