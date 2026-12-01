// 3D Model Viewer - Three.js loaded from CDN (see importmap in the HTML)
(async function () {
  const THREE = await import('three');
  const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
  const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { TDSLoader } = await import('three/addons/loaders/TDSLoader.js');
  const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
  const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');

  const $ = id => document.getElementById(id);
  const host = $('viewer');
  const statusEl = $('status');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x14181f);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 1000);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  const cv = renderer.domElement;
  cv.tabIndex = 0;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 5, 4);
  camera.add(key);
  scene.add(camera);

  const grid = new THREE.GridHelper(10, 20, 0x4cc2ff, 0x2f3846);
  scene.add(grid);

  const controls = new OrbitControls(camera, cv);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;

  // ---------- State ----------
  let model = null, baseScale = 1;
  let mode = 'camera';          // 'camera' = orbit the view, 'object' = move the model itself
  let wire = false, edgesOn = false, autoRotate = false;
  let tint = null, opacity = 1;
  let drag = null;
  const home = { pos: new THREE.Vector3(4.5, 3, 6), target: new THREE.Vector3() };
  camera.position.copy(home.pos);

  function resize() {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();

  // ---------- Helpers ----------
  const _r = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion();
  const Y = new THREE.Vector3(0, 1, 0);

  function rotateObject(aroundUp, aroundRight) {
    if (!model) return;
    _r.setFromMatrixColumn(camera.matrixWorld, 0);
    _u.setFromMatrixColumn(camera.matrixWorld, 1);
    _q.setFromAxisAngle(_u, aroundUp);    model.quaternion.premultiply(_q);
    _q.setFromAxisAngle(_r, aroundRight); model.quaternion.premultiply(_q);
  }
  function panObject(dx, dy) {
    if (!model) return;
    _r.setFromMatrixColumn(camera.matrixWorld, 0);
    _u.setFromMatrixColumn(camera.matrixWorld, 1);
    const dist = camera.position.distanceTo(model.position);
    const wpp = 2 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / cv.clientHeight;
    model.position.addScaledVector(_r, dx * wpp).addScaledVector(_u, -dy * wpp);
  }
  function scaleObject(f) {
    if (!model) return;
    const s = THREE.MathUtils.clamp(model.scale.x * f, baseScale * 0.05, baseScale * 40);
    model.scale.setScalar(s);
  }

  // ---------- Materials: colour, opacity, wireframe ----------
  function eachMat(fn) {
    if (!model) return;
    model.traverse(o => {
      if (o.userData.isEdge || !o.material) return;
      (Array.isArray(o.material) ? o.material : [o.material]).forEach(fn);
    });
  }
  function applyLook() {
    eachMat(m => {
      if (!m.userData.orig) {
        m.userData.orig = {
          color: m.color ? m.color.clone() : null,
          map: 'map' in m ? m.map : null,
          vc: m.vertexColors, opacity: m.opacity, transparent: m.transparent
        };
      }
      const o = m.userData.orig;
      if (tint && m.color) {
        m.color.set(tint);
        if ('map' in m) m.map = null;
        m.vertexColors = false;
      } else {
        if (o.color && m.color) m.color.copy(o.color);
        if ('map' in m) m.map = o.map;
        m.vertexColors = o.vc;
      }
      m.opacity = o.opacity * opacity;
      m.transparent = o.transparent || opacity < 1;
      m.depthWrite = !m.transparent;
      if ('wireframe' in m) m.wireframe = wire;
      m.needsUpdate = true;
    });
  }

  // ---------- Edge lines (outline of the surface) ----------
  function edgeColor() {
    const c = scene.background;
    return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) > 0.4 ? 0x111111 : 0xf2f2f2;
  }
  function setEdges(on) {
    edgesOn = on;
    if (!model) return;
    const meshes = [];
    model.traverse(o => { if (o.isMesh && !o.userData.isEdge) meshes.push(o); });
    meshes.forEach(m => {
      if (on && !m.userData.edges) {
        const e = new THREE.LineSegments(
          new THREE.EdgesGeometry(m.geometry, 25),
          new THREE.LineBasicMaterial({ color: edgeColor() }));
        e.userData.isEdge = true;
        m.add(e);
        m.userData.edges = e;
      }
      if (m.userData.edges) m.userData.edges.visible = on;
    });
  }
  function updateEdgeColor() {
    model && model.traverse(o => { if (o.userData.isEdge) o.material.color.set(edgeColor()); });
  }

  // ---------- Keyboard ----------
  const keys = new Set();
  addEventListener('keydown', e => {
    if (e.target.matches && e.target.matches('input[type=range], select')) return;
    if (e.key.startsWith('Arrow')) e.preventDefault();
    keys.add(e.key);
    if (e.key === 'r' || e.key === 'R') resetView();
  });
  addEventListener('keyup', e => {
    keys.delete(e.key);
    if (e.key === '+' || e.key === '=') { keys.delete('+'); keys.delete('='); }
    if (e.key === '-' || e.key === '_') { keys.delete('-'); keys.delete('_'); }
  });
  addEventListener('blur', () => keys.clear());

  const sph = new THREE.Spherical(), off = new THREE.Vector3();
  function applyKeys() {
    if (!keys.size) return;
    const step = 0.03;
    const left = keys.has('ArrowLeft'), right = keys.has('ArrowRight');
    const up = keys.has('ArrowUp'), down = keys.has('ArrowDown');
    const zin = keys.has('+') || keys.has('='), zout = keys.has('-') || keys.has('_');

    if (mode === 'object') {
      rotateObject((right ? step : 0) - (left ? step : 0), (down ? step : 0) - (up ? step : 0));
      if (zin) scaleObject(1.02);
      if (zout) scaleObject(0.98);
      return;
    }
    off.copy(camera.position).sub(controls.target);
    sph.setFromVector3(off);
    if (left) sph.theta -= step;
    if (right) sph.theta += step;
    if (up) sph.phi -= step;
    if (down) sph.phi += step;
    if (zin) sph.radius *= 0.98;
    if (zout) sph.radius *= 1.02;
    sph.phi = Math.max(0.05, Math.min(Math.PI - 0.05, sph.phi));
    off.setFromSpherical(sph);
    camera.position.copy(controls.target).add(off);
  }

  // ---------- Mouse: move the OBJECT in "object" mode ----------
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    cv.focus();
    if (mode !== 'object' || !model) return;
    drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey };
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (drag.pan) panObject(dx, dy);
    else rotateObject(dx * 0.01, dy * 0.01);
  });
  ['pointerup', 'pointercancel'].forEach(t => cv.addEventListener(t, () => { drag = null; }));
  cv.addEventListener('wheel', e => {
    if (mode !== 'object' || !model) return;
    e.preventDefault();
    scaleObject(Math.exp(-e.deltaY * 0.001));
  }, { passive: false });

  function loop() {
    requestAnimationFrame(loop);
    applyKeys();
    if (autoRotate && model && !drag) model.rotateOnWorldAxis(Y, 0.008);
    controls.update();
    renderer.render(scene, camera);
  }
  loop();

  // ---------- Loading ----------
  function geometryToObject(geo) {
    const hasColor = !!geo.getAttribute('color');
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    if (geo.index === null && geo.getAttribute('position').count % 3 !== 0) {
      return new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.01, vertexColors: hasColor, color: 0xffffff }));
    }
    return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: hasColor ? 0xffffff : 0x9ec9ff,
      vertexColors: hasColor, metalness: 0.1, roughness: 0.6, side: THREE.DoubleSide
    }));
  }

  function showModel(obj) {
    if (model) {
      scene.remove(model);
      model.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    }
    model = new THREE.Group();
    model.add(obj);
    scene.add(model);

    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    obj.position.sub(box.getCenter(new THREE.Vector3()));
    baseScale = 4 / (Math.max(size.x, size.y, size.z) || 1);
    grid.position.y = -(size.y * baseScale) / 2;

    applyLook();
    setEdges(edgesOn);
    resetView();
  }

  function resetView() {
    controls.target.copy(home.target);
    camera.position.copy(home.pos);
    controls.update();
    if (model) {
      model.position.set(0, 0, 0);
      model.quaternion.identity();
      model.scale.setScalar(baseScale);
    }
  }

  async function loadFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    statusEl.textContent = 'Loading ' + file.name + ' ...';
    try {
      let obj;
      if (ext === 'obj') {
        obj = new OBJLoader().parse(await file.text());
      } else {
        const buf = await file.arrayBuffer();
        if (ext === 'stl') obj = geometryToObject(new STLLoader().parse(buf));
        else if (ext === 'ply') obj = geometryToObject(new PLYLoader().parse(buf));
        else if (ext === 'fbx') obj = new FBXLoader().parse(buf, '');
        else if (ext === '3ds') obj = new TDSLoader().parse(buf, '');
        else if (ext === 'glb' || ext === 'gltf') {
          obj = await new Promise((res, rej) => new GLTFLoader().parse(buf, '', g => res(g.scene), rej));
        } else throw new Error('Unsupported format: .' + ext);
      }
      obj.traverse(o => {
        if (o.isMesh && !o.material) o.material = new THREE.MeshStandardMaterial({ color: 0x9ec9ff });
      });
      showModel(obj);
      statusEl.textContent = file.name + ' loaded.';
    } catch (err) {
      console.error(err);
      statusEl.textContent = 'Could not open ' + file.name + ': ' + err.message;
    }
  }



  // ---------- UI ----------
  $('file').addEventListener('change', e => {
    if (e.target.files[0]) loadFile(e.target.files[0]);
    e.target.value = '';
  });

  const helpText = {
    camera: 'Drag: orbit view | Right-drag: pan view | Wheel: zoom | Arrows: rotate view | + / -: zoom | R: reset',
    object: 'Drag: rotate object | Right-drag or Shift+drag: move object | Wheel: resize | Arrows: rotate object | + / -: resize | R: reset'
  };
  function setMode(m) {
    mode = m;
    drag = null;
    controls.enabled = (m === 'camera');
    $('mode-camera').setAttribute('aria-pressed', m === 'camera');
    $('mode-object').setAttribute('aria-pressed', m === 'object');
    $('help').textContent = helpText[m];
  }
  $('mode-camera').onclick = () => setMode('camera');
  $('mode-object').onclick = () => setMode('object');
  setMode('camera');

  $('grid').onchange = e => { grid.visible = e.target.checked; };
  $('edges').onchange = e => setEdges(e.target.checked);
  $('wire').onchange = e => { wire = e.target.checked; applyLook(); };
  $('spin').onchange = e => { autoRotate = e.target.checked; };
  $('color').oninput = e => { tint = e.target.value; applyLook(); };
  $('color-reset').onclick = () => { tint = null; applyLook(); };
  $('opacity').oninput = e => { opacity = parseFloat(e.target.value); applyLook(); };
  $('bg').oninput = e => { scene.background = new THREE.Color(e.target.value); updateEdgeColor(); };
  $('reset').onclick = resetView;
  $('shot').onclick = () => {
    renderer.render(scene, camera);
    const a = document.createElement('a');
    a.href = cv.toDataURL('image/png');
    a.download = 'model.png';
    a.click();
  };

  const drop = $('drop');
  let depth = 0;
  addEventListener('dragenter', e => { e.preventDefault(); depth++; drop.classList.add('on'); });
  addEventListener('dragleave', e => { e.preventDefault(); if (--depth <= 0) { depth = 0; drop.classList.remove('on'); } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => {
    e.preventDefault(); depth = 0; drop.classList.remove('on');
    if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
  });
})();
