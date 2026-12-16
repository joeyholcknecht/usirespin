(function () {
  function connectLiveState(handlers = {}) {
    let ws = null;
    let reconnectTimer = null;
    let closedManually = false;

    function notifyStatus(connected) {
      if (typeof handlers.onStatus === 'function') {
        handlers.onStatus(connected);
      }
    }

    async function fetchState() {
      try {
        const res = await fetch('/api/state', { cache: 'no-store', credentials: 'same-origin' });
        if (res.status === 401) {
          const nextUrl = encodeURIComponent(window.location.pathname + window.location.search);
          window.location.href = `/login?next=${nextUrl}`;
          return;
        }
        if (res.ok) {
          const data = await res.json();
          if (typeof handlers.onState === 'function') handlers.onState(data);
        }
      } catch (_) {}
    }

    function connect() {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}`;
      try {
        ws = new WebSocket(url);
      } catch (_) {
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        notifyStatus(true);
      };

      ws.onmessage = (msg) => {
        try {
          const payload = JSON.parse(msg.data);
          if (payload.type === 'respin_event') {
            if (typeof handlers.onRespinEvent === 'function') {
              handlers.onRespinEvent(payload.event, payload.state);
            } else if (typeof handlers.onState === 'function' && payload.state) {
              handlers.onState(payload.state);
            }
          } else if (payload.type === 'chip_in_event') {
            if (typeof handlers.onChipInEvent === 'function') {
              handlers.onChipInEvent(payload.chipIn, payload.state);
            } else if (typeof handlers.onState === 'function' && payload.state) {
              handlers.onState(payload.state);
            }
          } else if (payload.type === 'state' && payload.state) {
            if (typeof handlers.onState === 'function') {
              handlers.onState(payload.state);
            }
          }
        } catch (err) {
          console.error('WS parse error:', err);
        }
      };

      ws.onclose = () => {
        notifyStatus(false);
        if (!closedManually) scheduleReconnect();
      };

      ws.onerror = () => {
        try { ws.close(); } catch (_) {}
      };
    }

    function scheduleReconnect() {
      if (reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        fetchState();
        connect();
      }, 2000);
    }

    fetchState();
    connect();

    return {
      refresh: fetchState,
      close() {
        closedManually = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (ws) ws.close();
      }
    };
  }

  window.LiveStateClient = { connectLiveState };
})();
