// Keep event numbers only. Never put ticket details on a lock screen.
export function advance(previous, next) {
  const last = {
    newest: Math.max(previous?.newest || 0, next.newest || 0),
    opening: Math.max(previous?.opening || 0, next.opening || 0),
  }
  return {
    last,
    notify:
      !!previous &&
      next.count > 0 &&
      (last.newest > previous.newest || last.opening > previous.opening),
  }
}
export async function notifyChat(id, result, open) {
  const key = 'preventix-inbox-' + id
  function show() {
    const { notify, last } = advance(
      JSON.parse(localStorage.getItem(key) || 'null'),
      result,
    )
    localStorage.setItem(key, JSON.stringify(last))
    if (!notify) return
    open(false)
    if (
      localStorage.getItem('alerts-' + id) === 'on' &&
      window.Notification?.permission === 'granted'
    ) {
      const n = new Notification('Preventix · New ticket message', {
        tag: key,
        body: 'Open Chat to read the update.',
      })
      n.onclick = () => {
        window.focus()
        open(true)
        n.close()
      }
    }
  }
  if (navigator.locks) await navigator.locks.request(key, show)
  else show()
}
