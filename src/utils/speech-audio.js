export const WAV_MIME_TYPE = 'audio/wav';
export const MP3_MIME_TYPE = 'audio/mpeg';

export function isValidSpeechAudio(audio, mimeType, maxBytes) {
  if (!Buffer.isBuffer(audio) || audio.length < 4 || audio.length > maxBytes) return false;
  if (mimeType === WAV_MIME_TYPE) return audio.toString('ascii', 0, 4) === 'RIFF';
  if (mimeType === MP3_MIME_TYPE) {
    return audio.toString('ascii', 0, 3) === 'ID3'
      || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0);
  }
  return false;
}
