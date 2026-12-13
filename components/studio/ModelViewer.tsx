'use client';
// three is loaded only here, and this file is only loaded by the print page.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useT } from './useStudio';

export default function ModelViewer({ source, colorHex, label }: { source: ArrayBuffer | string | null; colorHex: string; label: string }) {
  const { t } = useT();
  const host = useRef<HTMLDivElement>(null);
  const meshRef = useRef<THREE.Mesh | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');

  // scene lives as long as the component
  const three = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; stop: () => void } | null>(null);
  useEffect(() => {
    const el = host.current; if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setState('error'); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
    camera.up.set(0, 0, 1); camera.position.set(180, -220, 160);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9488, 1.1));
    const d = new THREE.DirectionalLight(0xffffff, 1.4); d.position.set(150, -100, 250); scene.add(d);
    const plate = new THREE.GridHelper(260, 26, 0x9a9488, 0xcfc8ba); plate.rotation.x = Math.PI / 2; scene.add(plate);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.target.set(0, 0, 30);
    const resize = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    let raf = 0;
    const loop = () => { raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
    loop();
    three.current = { renderer, scene, camera, controls, stop: () => { cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); renderer.dispose(); renderer.domElement.remove(); } };
    return () => { three.current?.stop(); three.current = null; };
  }, []);

  useEffect(() => {
    const T = three.current; if (!T) return;
    let cancelled = false;
    if (meshRef.current) { T.scene.remove(meshRef.current); meshRef.current.geometry.dispose(); (meshRef.current.material as THREE.Material).dispose(); meshRef.current = null; }
    if (!source) { setState('idle'); return; }
    setState('loading');
    (async () => {
      try {
        const buf = typeof source === 'string' ? await (await fetch(source)).arrayBuffer() : source;
        if (cancelled) return;
        const geo = new STLLoader().parse(buf);
        geo.computeVertexNormals();
        geo.computeBoundingBox();
        const bb = geo.boundingBox!;
        geo.translate(-(bb.min.x + bb.max.x) / 2, -(bb.min.y + bb.max.y) / 2, -bb.min.z); // sit on the plate, centred
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.55, metalness: 0.05 }));
        T.scene.add(mesh); meshRef.current = mesh;
        const size = bb.getSize(new THREE.Vector3()); const r = Math.max(size.x, size.y, size.z);
        T.controls.target.set(0, 0, size.z / 2);
        T.camera.position.set(r * 1.5, -r * 1.9, r * 1.3 + size.z / 2);
        setState('ready');
      } catch { if (!cancelled) setState('error'); }
    })();
    return () => { cancelled = true; };
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (meshRef.current) (meshRef.current.material as THREE.MeshStandardMaterial).color.set(colorHex); }, [colorHex]);

  return (
    <div className="viewer" role="img" aria-label={label}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      {state !== 'ready' && (
        <div className="ph">{state === 'loading' ? t('loading') : state === 'error' ? t('couldNotLoad') : t('previewMissing')}</div>
      )}
    </div>
  );
}
