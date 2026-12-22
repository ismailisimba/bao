// Real-time Socket.IO client supporting Web, PWA, and Capacitor Android (cross-origin to bao.mnembo.com).
import { getApiBase } from './native.js';

let socket = null;
let currentRoomGameId = null;
let inLobby = false;

export function connectToServer(token, handlers = {}) {
    disconnectServer();
    if (!token || typeof window.io !== 'function') return null;

    const base = getApiBase() || undefined;
    socket = window.io(base, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 6000,
    });

    socket.on('connect', () => {
        handlers.onConnect?.();
        if (inLobby) socket.emit('lobby_join');
        if (currentRoomGameId) socket.emit('join_game', { gameId: currentRoomGameId });
    });

    socket.on('disconnect', (reason) => {
        handlers.onDisconnect?.(reason);
    });

    socket.on('connect_error', (err) => {
        handlers.onConnectError?.(err?.message || 'Connection failed');
    });

    socket.on('game_state_update', (data) => handlers.onGameStateUpdate?.(data));
    socket.on('game_over', (data) => handlers.onGameOver?.(data));
    socket.on('lobby_update', () => handlers.onLobbyUpdate?.());
    socket.on('opponent_joined', (data) => handlers.onOpponentJoined?.(data));
    socket.on('room_presence', (data) => handlers.onRoomPresence?.(data));
    socket.on('queue_status', (data) => handlers.onQueueStatus?.(data));
    socket.on('match_found', (data) => handlers.onMatchFound?.(data));
    socket.on('draw_offered', (data) => handlers.onDrawOffered?.(data));
    socket.on('draw_declined', (data) => handlers.onDrawDeclined?.(data));
    socket.on('rematch_requested', (data) => handlers.onRematchRequested?.(data));
    socket.on('rematch_started', (data) => handlers.onRematchStarted?.(data));
    socket.on('emote_received', (data) => handlers.onEmoteReceived?.(data));
    socket.on('error', (err) => handlers.onError?.(err?.message || 'Server error'));

    return socket;
}

export function disconnectServer() {
    currentRoomGameId = null;
    inLobby = false;
    if (socket) {
        socket.removeAllListeners();
        socket.disconnect();
        socket = null;
    }
}

export function isSocketConnected() {
    return Boolean(socket?.connected);
}

export function joinLobbyRoom() {
    inLobby = true;
    socket?.emit('lobby_join');
}

export function leaveLobbyRoom() {
    inLobby = false;
    socket?.emit('lobby_leave');
}

export function joinMatchQueue({ variant, timeControl }) {
    socket?.emit('queue_join', { variant, timeControl });
}

export function leaveMatchQueue() {
    socket?.emit('queue_leave');
}

export function joinGameRoom(gameId) {
    currentRoomGameId = gameId;
    socket?.emit('join_game', { gameId });
}

export function leaveGameRoom(gameId) {
    const id = gameId || currentRoomGameId;
    if (id) socket?.emit('leave_game', { gameId: id });
    if (!gameId || gameId === currentRoomGameId) currentRoomGameId = null;
}

export function sendMove(gameId, move, expectedMoveNumber) {
    socket?.emit('make_move', { gameId, move, expectedMoveNumber });
}

export function resignGame(gameId) {
    socket?.emit('resign_game', { gameId });
}

export function offerDraw(gameId) {
    socket?.emit('offer_draw', { gameId });
}

export function respondDraw(gameId, accept) {
    socket?.emit('respond_draw', { gameId, accept });
}

export function requestRematch(gameId) {
    socket?.emit('request_rematch', { gameId });
}

export function sendEmote(gameId, emoteId) {
    socket?.emit('send_emote', { gameId, emoteId });
}
