export function automaticTimeCommand (): string {
  const now = new Date()
  return `time ${Math.floor(now.getTime() / 1000)} ${-now.getTimezoneOffset()}`
}
