// One local stage, separate from the questions and switch targets. High
// contrast removes the scenery and avoids starting a new WebGL context.
const triviaStudio = (() => {
    'use strict';
    const canvas = document.getElementById('stage');
    let renderer, scene, camera, pending, unavailable = false, graphics;
    let enabled = false, still = false, frame = 0, start = 0;
    const beams = [], marquees = [], lamps = [];
    const steel = 0x25245c, gold = 0xffcc61, aqua = 0x6deaff;

    function build(T) {
        // A 2D studio remains usable if WebGL is disabled on the PC.
        const context = canvas.getContext('webgl2',graphics.rendererOptions({antialias:true,alpha:false}));
        if (!context) { unavailable = true; return; }
        renderer = new T.WebGLRenderer({canvas,context});
        renderer.outputEncoding = T.sRGBEncoding;
        camera = new T.PerspectiveCamera(36,1,0.3,90);
        camera.position.set(0,4.4,18);
        camera.lookAt(0,3.3,0);
        scene = new T.Scene();
        scene.background = new T.Color(0x090925);
        scene.fog = new T.Fog(0x15123b,20,43);
        scene.add(new T.HemisphereLight(0xead7ff,0x3a225f,.53));
        const key = new T.DirectionalLight(0xffe6be,.67);
        key.position.set(-5,8,6);
        scene.add(key);
        const materials = new Map();
        function surface(color, lit) {
            const key = color + ':' + lit;
            if (!materials.has(key)) materials.set(key, lit
                ? new T.MeshBasicMaterial({color})
                : new T.MeshPhongMaterial({color,specular:0x44327a,shininess:65}));
            return materials.get(key);
        }
        function mesh(geometry,mat,x,y,z,parent = scene) {
            const obj = new T.Mesh(geometry,mat);
            obj.position.set(x,y,z);
            parent.add(obj);
            return obj;
        }
        // Circular stage, three tiers and continuous neon edges.
        function tier(y,radius,color) {
            mesh(new T.CylinderGeometry(radius,radius,.28,96),surface(color,false),0,y,-4);
            for (const [inset,light] of [[.12,aqua],[.35,gold]]) {
                const rim = mesh(new T.TorusGeometry(radius-inset,.036,6,96),surface(light,true),0,y+.14,-4);
                rim.rotation.x = Math.PI/2;
            }
        }
        mesh(new T.PlaneGeometry(55,40),surface(0x181442,false),0,-1,0).rotation.x = -Math.PI/2;
        tier(-.8,14,0x242164);
        tier(-.45,12,0x24275e);
        tier(-.1,10,0x36236b);
        tier(8.7,11,0x201d50);
        const beamTexture = document.createElement('canvas');
        beamTexture.width = beamTexture.height = 128;
        const c = beamTexture.getContext('2d');
        const gradient = c.createLinearGradient(0,0,0,128);
        gradient.addColorStop(0,'rgba(235,245,255,.28)');
        gradient.addColorStop(.32,'rgba(163,218,255,.09)');
        gradient.addColorStop(1,'rgba(163,150,255,0)');
        c.fillStyle = gradient;
        c.fillRect(0,0,128,128);
        const haze = new T.MeshBasicMaterial({map:new T.CanvasTexture(beamTexture),
            transparent:true,depthWrite:false,blending:T.AdditiveBlending});
        const bulb = new T.SphereGeometry(.085,8,6);
        const box = new T.BoxGeometry();
        function bar(root,x,y,z,w,h,d,material) {
            const b = mesh(box, material, x,y,z,root);
            b.scale.set(w,h,d);
            return b;
        }
        // Curved backdrop segmented by lit fins with rows of actual bulbs.
        for (let i=-10; i<=10; i++) {
            const a=i*.178;
            const wing = new T.Group();
            wing.position.set(10.65*Math.sin(a),0,3.3-10.65*Math.cos(a));
            wing.rotation.y=-a;
            scene.add(wing);
            bar(wing,0,4,-.22,1.92,9,.46,surface(i%2 ? 0x211e65:0x383680,false));
            bar(wing,0,3.95,.07,1.56,7.7,.14,surface(0x13144a,false));
            bar(wing,0,4,.15,1.24,7.4,.08,surface(0x383778,false));
            const strip = new T.MeshBasicMaterial({color:Math.abs(i)%2?aqua:gold});
            marquees.push(strip);
            for (const side of [-1,1]) bar(wing,.74*side,4,.18,.048,8,.115,strip);
            for (let j=0;j<17;j++) {
                mesh(bulb,surface(j%2?0xfff9d3:0xffca6e,true),0,.37+.46*j,.23,wing);
            }
            const reflector = bar(wing,0,0,1,1.3,.018,2,surface(steel,false));
            reflector.rotation.x = -.033;
        }
        for (const side of [-1,1]) {
            const light = new T.PointLight(side===1?0x567aff:0x874bff,.82,14);
            light.position.set(7*side,3,3);
            scene.add(light);
            lamps.push(light);
            for (let i=0;i<4;i++) {
                const origin = new T.Group();
                origin.position.set(side*(4.8+i*1.38),8.2,2-i*1.5);
                scene.add(origin);
                const swing = side*(.73-.35*i);
                origin.rotation.z=swing;
                const cover = mesh(new T.CylinderGeometry(.38,.31,.62,16),surface(steel,false),0,0,0,origin);
                cover.rotation.x = -.2;
                mesh(new T.CylinderGeometry(.27,.27,.12,16),surface(0xfff4bf,true),0,-.33,.04,origin);
                mesh(new T.CylinderGeometry(.21,2.6,11,16,1,true),haze,0,-5.85,0,origin);
                beams.push({origin,swing,side});
            }
        }
        // A warm backlit medallion behind the main marquee.
        for (let i=0;i<3;i++) {
            mesh(new T.TorusGeometry(5+i*.55,.055,6,96),surface(i===1 ? gold:aqua,true),0,3.95,-4);
        }
        resize();
    }
    function draw() {
        if (!renderer || !enabled || document.hidden || unavailable) return;
        renderer.render(scene,camera);
    }
    function resize() {
        if (!renderer || !enabled || unavailable) return;
        const w=innerWidth,h=innerHeight;
        camera.aspect=w/h;
        camera.fov = Math.max(29,Math.min(66,2*Math.atan(10.4/(18*camera.aspect))*180/Math.PI));
        camera.updateProjectionMatrix();
        renderer.setPixelRatio(graphics.pixelRatio(1,w,h));
        renderer.setSize(w,h,false);
        draw();
    }
    function animate(time) {
        const t = Math.min(1,(time-start)/1250);
        const power = Math.sin(Math.PI*t);
        for (const {origin,swing,side} of beams) origin.rotation.z=swing+side*.48*power;
        for (const light of lamps) light.intensity=.82+power*1.25;
        draw();
        if (t<1 && enabled && !still) frame = requestAnimationFrame(animate);
    }
    function result(correct) {
        if (!enabled || !renderer || unavailable) return;
        cancelAnimationFrame(frame);
        for (const mat of marquees) mat.color.setHex(correct ? 0x76ffc3 : 0xff7c6f);
        if (still || graphics.isLightweight()) draw();
        else { start=performance.now(); frame=requestAnimationFrame(animate); }
    }
    function update(settings, quality) {
        graphics = quality;
        enabled = !settings.contrast;
        still = settings.reduceMotion;
        if (!enabled || still) cancelAnimationFrame(frame);
        if (enabled && !pending && !unavailable) {
            pending = import('/bennyshub/shared/offline-vendor/three-0.150.1.module.js')
                .then(build)
                .then(()=>{canvas.hidden=!enabled || unavailable;})
                .catch(()=>{unavailable=true;canvas.hidden=true;});
        }
        canvas.hidden = !enabled || !renderer || unavailable;
        resize();
    }
    window.addEventListener('resize',resize);
    document.addEventListener('visibilitychange',draw);
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();unavailable=true;canvas.hidden=true;});
    canvas.addEventListener('webglcontextrestored',()=>{unavailable=false;canvas.hidden=!enabled;resize();});
    window.addEventListener('pagehide',e=>{
        if (e.persisted || !renderer) return;
        cancelAnimationFrame(frame);
        renderer.dispose();
    });
    return {update,result};
})();
