/**
 * Converts seconds to an SMPTE timecode string.
 * @param {number} sec - Time in seconds
 * @param {number} fps - Frames per second (e.g. 23.976, 29.97, 30, 60)
 * @param {boolean} drop - Whether to use Drop-Frame timecode (29.97 / 59.94 only, ignored otherwise)
 * @returns {string} HH:MM:SS:FF for NDF, HH;MM;SS;FF for DF
 */
export function secToTimecode(sec, fps, drop = false) {
    const base = Math.round(fps); // timecode counts whole frames per second: 24, 30, 60
    const isDf = drop && (Math.abs(fps - 29.97) < 0.01 || Math.abs(fps - 59.94) < 0.01);
    let frames = Math.round(sec * fps);

    if (isDf) {
        // DF skips the first 2 labels (4 at 59.94) of every minute except each 10th.
        const dropped = base / 15;
        const perMinute = base * 60 - dropped;
        const perTenMinutes = perMinute * 10 + dropped;
        const rest = frames % perTenMinutes;
        frames += dropped * 9 * Math.floor(frames / perTenMinutes)
            + dropped * Math.max(0, Math.floor((rest - dropped) / perMinute));
    }

    const totalSec = Math.floor(frames / base);
    return [Math.floor(totalSec / 3600), Math.floor(totalSec / 60) % 60, totalSec % 60, frames % base]
        .map(v => String(v).padStart(2, '0')).join(isDf ? ';' : ':');
}
