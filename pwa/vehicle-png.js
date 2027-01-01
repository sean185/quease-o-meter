import { labels } from './journey-summary.js';

// Render from the restricted shareFields projection only. No image imports.
export function drawVehicle(canvas, card) {
  canvas.width = 900;
  canvas.height = 1100;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#102333';
  ctx.fillRect(0,0,900,1100);
  function text(value, x, y, size, color = '#f6faff') {
    ctx.font = '600 ' + size + 'px system-ui';
    ctx.fillStyle = color;
    ctx.fillText(value,x,y);
  }
  text('QUEASE-O-METER    /    RIDE COMFORT',60,88,28,'#89e1ce');
  text(card.name,60,210,68);
  ctx.strokeStyle = '#89e1ce';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(530,200);
  ctx.lineTo(544,148);
  ctx.lineTo(595,140);
  ctx.quadraticCurveTo(660,52,757,141);
  ctx.lineTo(823,160);
  ctx.lineTo(835,200);
  ctx.closePath();
  ctx.stroke();
  for (const x of [595,773]) {
    ctx.beginPath();
    ctx.arc(x,200,25,0,2*Math.PI);
    ctx.fillStyle = '#102333';
    ctx.fill();
    ctx.stroke();
  }
  text(String(card.overall ?? '—'),60,390,136);
  text('/ 100',310,390,36);
  text(card.evidence.toUpperCase() + '   ·   ' + card.rides + (card.rides === 1 ? ' RIDE' : ' RIDES'),60,464,32,'#f7d08e');
  card.stats.forEach(({id,score},i) => {
    const y = 575 + i*128;
    text(labels[id],60,y,38);
    text(String(score ?? '—'),754,y,38);
    ctx.fillStyle = '#385063';
    ctx.fillRect(60,y+26,780,18);
    ctx.fillStyle = '#89e1ce';
    ctx.fillRect(60,y+26,780*(score ?? 0)/100,18);
  });
  text('Higher means calmer measured motion.',60,977,30);
  text('Phone estimates vary by road, speed and mount.',60,1032,28,'#bbd5de');
}
