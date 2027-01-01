// Both previews use a common focal point in the original, oriented photo.
export function cropRect(width,height,aspect,{x,y,zoom}) {
  const w = Math.min(width,height*aspect)/zoom;
  const h = w/aspect;
  const left = Math.max(0,Math.min(width-w,x*width-w/2));
  const top = Math.max(0,Math.min(height-h,y*height-h/2));
  return {left,top,w,h};
}

export function setupAvatar(getCar,save) {
  const $ = id => document.getElementById(id);
  const dialog = $('photoEditor'), canvas = $('photoCard'), tile = $('photoTile');
  const zoom = $('photoZoom'), input = $('garAvatarInput'), status = $('photoStatus');
  let photo, source, carId, drag, crop, rect, request = 0;
  function draw(target) {
    const {width,height} = target;
    const r = cropRect(photo.naturalWidth,photo.naturalHeight,width/height,crop);
    const ctx = target.getContext('2d');
    ctx.fillStyle = '#10283a';
    ctx.fillRect(0,0,width,height);
    ctx.drawImage(photo,r.left,r.top,r.w,r.h,0,0,width,height);
    return r;
  }
  function render() {
    if (!photo) return;
    rect = draw(canvas);
    draw(tile);
    zoom.value = crop.zoom;
    $('photoScale').textContent = crop.zoom.toFixed(2) + '×';
  }
  function reset() {
    crop = {x:.5,y:.5,zoom:1};
    render();
  }
  async function edit(file) {
    const car = getCar();
    if (!car) return;
    const id = ++request;
    carId = car.car_id;
    const original = file || car.avatar_source || car.avatar_data_url;
    if (!original) return;
    if (!dialog.open) dialog.showModal();
    status.textContent = 'Loading photo…';
    $('savePhoto').disabled = true;
    photo = null;
    for (const c of [canvas,tile]) c.getContext('2d').clearRect(0,0,c.width,c.height);
    const url = typeof original === 'string' ? null : URL.createObjectURL(original);
    try {
      const image = new Image();
      image.src = url || original;
      await image.decode();
      if (id !== request) return;
      photo = image;
      source = original;
      if (!file && car.avatar_crop) { crop = {...car.avatar_crop}; render(); }
      else reset();
      status.textContent = !file && !car.avatar_source
        ? 'This is the saved crop. Choose the original photo to recover the full frame.'
        : 'Full photo stays on this device. Shared cards use an illustration.';
      $('savePhoto').disabled = false;
    } catch {
      if (id === request) status.textContent = 'Could not read this photo. Try a JPEG or PNG.';
    } finally { if (url) URL.revokeObjectURL(url); }
  }
  function pan(x,y) {
    crop.x = Math.max(0,Math.min(1,x/photo.naturalWidth));
    crop.y = Math.max(0,Math.min(1,y/photo.naturalHeight));
    render();
  }
  canvas.onpointerdown = e => {
    if (!photo) return;
    canvas.setPointerCapture(e.pointerId);
    drag = {x:e.clientX,y:e.clientY,...rect};
  };
  canvas.onpointermove = e => {
    if (!drag || !photo || !canvas.hasPointerCapture(e.pointerId)) return;
    pan(drag.left+drag.w*(.5-(e.clientX-drag.x)/canvas.clientWidth),
        drag.top+drag.h*(.5-(e.clientY-drag.y)/canvas.clientHeight));
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.onkeydown = e => {
    if (!photo || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    pan(rect.left+rect.w*(.5+(e.key==='ArrowRight'? .04 : e.key==='ArrowLeft'? -.04 : 0)),
        rect.top+rect.h*(.5+(e.key==='ArrowDown'? .04 : e.key==='ArrowUp'? -.04 : 0)));
  };
  zoom.oninput = () => { if (photo) { crop.zoom = +zoom.value; render(); } };
  $('resetPhoto').onclick = reset;
  $('cancelPhoto').onclick = () => dialog.close();
  dialog.onclose = () => { request++; photo = source = drag = null; };
  $('savePhoto').onclick = async () => {
    if (!photo || getCar()?.car_id !== carId) return;
    const id = request;
    $('savePhoto').disabled = $('replacePhoto').disabled = true;
    try {
      await save(carId, {
        avatar_source: source instanceof Blob ? source.slice(0,source.size,source.type) : source,
        avatar_crop:{...crop},
        avatar_data_url:canvas.toDataURL('image/jpeg',.9),
        avatar_tile:tile.toDataURL('image/jpeg',.9)
      });
      if (request === id) dialog.close();
    } catch {
      if (request !== id) return;
      status.textContent = 'Could not save the photo. Check available storage and try again.';
      $('savePhoto').disabled = false;
    } finally { $('replacePhoto').disabled = false; }
  };
  $('replacePhoto').onclick = $('btnUploadAvatar').onclick = () => input.click();
  $('garAvatarBox').onclick = () => getCar()?.avatar_data_url ? edit() : input.click();
  input.onchange = () => {
    const file = input.files[0];
    input.value = '';
    if (file) edit(file);
  };
}
