/**
 * Converts an .srt subtitle string to WebVTT (.vtt) format
 * so HTML5 <track> can display it natively on .mkv / .mp4 videos.
 */
export function srtToVttBlobUrl(content: string, isAlreadyVtt = false): string {
  const vtt = isAlreadyVtt
    ? content
    : 'WEBVTT\n\n' +
      content
        .replace(/\r\n/g, '\n')
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');

  const blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
  return URL.createObjectURL(blob);
}
