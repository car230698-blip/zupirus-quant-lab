const canvas = document.querySelector('#chart');
const values = JSON.parse(document.querySelector('#series').textContent);
function draw() {
  const w = canvas.clientWidth, h = canvas.clientHeight, scale = devicePixelRatio;
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const min = Math.min(...values), range = Math.max(...values) - min || 1;
  const points = values.map((v,i) => [3+i*(w-6)/(values.length-1),h-12-(v-min)*(h-24)/range]);
  ctx.strokeStyle = '#30434e';
  for(let y=15;y<h;y+=35){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
  ctx.beginPath();
  points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
  ctx.lineWidth=2.5; ctx.strokeStyle='#90f6cc';ctx.stroke();
  ctx.lineTo(w-3,h);ctx.lineTo(3,h);ctx.closePath();
  const fill=ctx.createLinearGradient(0,0,0,h);
  fill.addColorStop(0,'#75eabb55');fill.addColorStop(1,'#75eabb00');
  ctx.fillStyle=fill;ctx.fill();
}
new ResizeObserver(draw).observe(canvas);
const updates = document.querySelector('#updates');
async function poll() {
  try {
    const response = await fetch(updates.dataset.url, {cache:'no-store'});
    if (!response.ok) throw new Error();
    const latest = await response.json();
    const notice = document.querySelector('#notice');
    if (latest.stamp !== updates.dataset.time) {
      notice.textContent = 'Cập nhật mới · ' + latest.state + ' · ' + latest.price + ' ';
      const link = document.createElement('a');
      link.href = location.href;
      link.textContent = 'Xem hồ sơ mới nhất';
      notice.append(link);
    }
  } catch {
    document.querySelector('#notice').textContent = 'Tạm mất kết nối cập nhật.';
  }
}
setInterval(poll, 30000);
