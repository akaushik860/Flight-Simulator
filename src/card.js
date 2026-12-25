// The picture players share after a flight: the aircraft, the score and where to play.
export const SITE = 'tinygamepad.com/clearfield-flight';
const W = 1080, H = 1350, PHOTO = 850, FONT = '"Avenir Next", "Segoe UI", system-ui, sans-serif';

// Words on the card, and the message sent with it.
export function cardText({ score, grade, place, line, extra, daily, rank, challenge, landing }) {
  return {
    title: grade ?? 'Safe landing',
    score: score === null || score === undefined ? '' : `${score}`,
    place, line, extra,
    badge: !daily ? '' : rank <= 3 ? `${['1st', '2nd', '3rd'][rank - 1]} in the world today` : 'Daily challenge',
    dare: !!score,
    metal: rank <= 3 ? ['#ffd23c', '#cfd8de', '#e39a5f'][rank - 1] : '',
    message: challenge ? `I scored ${score}/100 in the Clearfield Flight daily challenge: ${challenge}. Hey, can you beat me?` : landing ? `My landing at ${landing} scored ${score}/100 in Clearfield Flight. Hey, can you beat me?` : `I ${score ? `scored ${score}/100` : 'landed safely'}${place ? ` ${place.startsWith('Landed') ? place.replace('Landed', 'landing') : `flying ${place}`}` : ''} in Clearfield Flight. Can you beat me?`,
  };
}

export function drawCard(photo, t) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#0c1318'; g.fillRect(0, 0, W, H);
  if (photo) {
    const k = Math.max(W / photo.width, PHOTO / photo.height), w = photo.width * k, h = photo.height * k;
    g.save(); g.beginPath(); g.rect(0, 0, W, PHOTO); g.clip();
    g.imageSmoothingQuality = 'high';
    g.drawImage(photo, (W - w) / 2, (PHOTO - h) / 2, w, h);
    g.restore();
  }
  // Shrinks words that would not fit.
  const text = (words, x, y, size, weight, color, align = 'left', most = W - 120) => {
    g.textAlign = align; g.fillStyle = color;
    do g.font = `${weight} ${size}px ${FONT}`; while (g.measureText(words).width > most && (size -= 2) > 16);
    g.fillText(words, x, y);
  };
  if (t.badge) {
    g.font = `700 34px ${FONT}`;
    const w = g.measureText(t.badge).width + 56;
    g.fillStyle = t.metal || '#ffd23c'; g.beginPath(); g.roundRect(60, 60, w, 68, 10); g.fill();
    text(t.badge, 88, 106, 34, 700, '#17130a');
  }
  const wide = t.score ? W - 420 : W - 120;
  text(t.title, 60, PHOTO + 104, 68, 700, '#eef3f5', 'left', wide);
  if (t.place) text(t.place, 60, PHOTO + 176, 44, 600, '#eef3f5', 'left', wide);
  if (t.line) text(t.line, 60, PHOTO + 236, 34, 500, '#a9b8c1', 'left', wide);
  if (t.extra) text(t.extra, 60, PHOTO + 288, 34, 500, '#a9b8c1', 'left', wide);
  if (t.score) {
    text(t.score, W - 60, PHOTO + 186, 190, 700, '#ffd23c', 'right');
    text('out of 100', W - 60, PHOTO + 240, 34, 500, '#a9b8c1', 'right');
  }
  g.fillStyle = '#24323b'; g.fillRect(0, H - 130, W, 130);
  text(t.dare ? 'Can you beat me?' : 'Clearfield Flight', 60, H - 48, 46, 700, '#eef3f5');
  text(SITE, W - 60, H - 50, 34, 600, '#ffd23c', 'right', 560);
  return cv;
}
