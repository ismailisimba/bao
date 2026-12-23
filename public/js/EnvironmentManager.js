import * as THREE from '../vendor/three/three.module.js';

export default class EnvironmentManager {
    constructor(scene, renderer, { isMobile = false } = {}) {
        this.scene = scene;
        this.renderer = renderer;
        this.isMobile = isMobile;

        this.pmremGenerator = new THREE.PMREMGenerator(renderer);
        this.pmremGenerator.compileEquirectangularShader();
        this.currentEnvRenderTarget = null;
        this.currentFloorTexture = null;

        this.environments = ['zanzibar', 'serengeti', 'kilwa'];
        this.currentEnvIndex = 0;

        const shadowSize = isMobile ? 1024 : 2048;
        this.dirLight = new THREE.DirectionalLight(0xffffff, 2.0);
        this.dirLight.castShadow = true;
        this.dirLight.shadow.mapSize.width = shadowSize;
        this.dirLight.shadow.mapSize.height = shadowSize;
        this.dirLight.shadow.camera.near = 0.5;
        this.dirLight.shadow.camera.far = 1500;
        this.dirLight.shadow.camera.left = -450;
        this.dirLight.shadow.camera.right = 450;
        this.dirLight.shadow.camera.top = 450;
        this.dirLight.shadow.camera.bottom = -450;
        this.scene.add(this.dirLight);

        this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 0.85);
        this.scene.add(this.hemiLight);

        // Soft warm gallery fill light so carved pit interiors, cowries, and metallic inlays shine clearly
        this.fillLight = new THREE.DirectionalLight(0xffe9c8, 0.72);
        this.fillLight.position.set(-140, 260, 180);
        this.scene.add(this.fillLight);

        const floorGeo = new THREE.PlaneGeometry(5000, 5000);
        this.floorMat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0.08 });
        this.floorMesh = new THREE.Mesh(floorGeo, this.floorMat);
        this.floorMesh.rotation.x = -Math.PI / 2;
        this.floorMesh.position.y = -50;
        this.floorMesh.receiveShadow = true;
        this.scene.add(this.floorMesh);

        this.pointLights = [];
        this.decorations = new THREE.Group();
        this.scene.add(this.decorations);
    }

    _disposeDecorations() {
        this.decorations.traverse((obj) => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
                if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
                else obj.material.dispose();
            }
        });
        this.decorations.clear();
    }

    _setFloorTexture(tex) {
        if (this.currentFloorTexture) {
            this.currentFloorTexture.dispose();
        }
        this.currentFloorTexture = tex;
        this.floorMat.map = tex;
        this.floorMat.needsUpdate = true;
    }

    setEnvironment(name) {
        const idx = this.environments.indexOf(name);
        if (idx >= 0) this.currentEnvIndex = idx;

        this.pointLights.forEach((l) => this.scene.remove(l));
        this.pointLights = [];
        this._disposeDecorations();

        if (name === 'serengeti') this.setupSerengeti();
        else if (name === 'kilwa') this.setupKilwa();
        else this.setupZanzibar();

        this.updateEnvironmentMap();
    }

    cycleEnvironment() {
        this.currentEnvIndex = (this.currentEnvIndex + 1) % this.environments.length;
        const nextEnv = this.environments[this.currentEnvIndex];
        this.setEnvironment(nextEnv);
        return nextEnv;
    }

    updateEnvironmentMap() {
        const pmremScene = new THREE.Scene();
        pmremScene.background = this.scene.background;
        const nextRT = this.pmremGenerator.fromScene(pmremScene);
        if (this.currentEnvRenderTarget) {
            this.currentEnvRenderTarget.dispose();
        }
        this.currentEnvRenderTarget = nextRT;
        this.scene.environment = nextRT.texture;
    }

    generateNoiseTexture(baseColorHex, noiseColorHex, density, scale = 1.0) {
        const size = this.isMobile ? 256 : 512;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = baseColorHex;
        ctx.fillRect(0, 0, size, size);

        const count = Math.floor(size * size * density);
        ctx.fillStyle = noiseColorHex;
        for (let i = 0; i < count; i++) {
            ctx.fillRect(Math.random() * size, Math.random() * size, scale, scale);
        }

        const texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(20, 20);
        texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
    }

    generateStoneTexture() {
        const size = this.isMobile ? 256 : 512;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = '#252828';
        ctx.fillRect(0, 0, size, size);

        const cols = 8;
        const rows = 8;
        const cellW = size / cols;
        const cellH = size / rows;
        const margin = size / 85;

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const ox = (Math.random() - 0.5) * (size / 50);
                const oy = (Math.random() - 0.5) * (size / 50);
                const shade = Math.floor(95 + Math.random() * 40);
                ctx.fillStyle = `rgb(${shade}, ${shade + 5}, ${shade + 10})`;
                ctx.beginPath();
                const x = c * cellW + margin + ox;
                const y = r * cellH + margin + oy;
                const w = cellW - margin * 2;
                const h = cellH - margin * 2;
                ctx.moveTo(x + Math.random() * 4, y + Math.random() * 4);
                ctx.lineTo(x + w - Math.random() * 4, y + Math.random() * 4);
                ctx.lineTo(x + w - Math.random() * 4, y + h - Math.random() * 4);
                ctx.lineTo(x + Math.random() * 4, y + h - Math.random() * 4);
                ctx.closePath();
                ctx.fill();
            }
        }

        const texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(15, 15);
        texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
    }

    setupZanzibar() {
        this.scene.background = new THREE.Color(0xd98e54);
        this.scene.fog = new THREE.FogExp2(0xd98e54, 0.0005);

        this.dirLight.color.setHex(0xffe1b5);
        this.dirLight.intensity = 2.1;
        this.dirLight.position.set(-150, 140, 280);

        this.hemiLight.color.setHex(0xffb778);
        this.hemiLight.groundColor.setHex(0x2e4a7d);
        this.hemiLight.intensity = 1.0;

        this.floorMat.roughness = 0.92;
        this._setFloorTexture(this.generateNoiseTexture('#dfc498', '#c1a272', 0.12, 2));
        this.addZanzibarShells();
    }

    setupSerengeti() {
        this.scene.background = new THREE.Color(0x7ec0ee);
        this.scene.fog = new THREE.FogExp2(0x7ec0ee, 0.0003);

        this.dirLight.color.setHex(0xfff6e5);
        this.dirLight.intensity = 2.4;
        this.dirLight.position.set(100, 380, 120);

        this.hemiLight.color.setHex(0xffffff);
        this.hemiLight.groundColor.setHex(0x8b7765);
        this.hemiLight.intensity = 0.85;

        this.floorMat.roughness = 1.0;
        this._setFloorTexture(this.generateNoiseTexture('#8b7765', '#a2907c', 0.16, 1.5));
        this.addSerengetiGrass();
    }

    setupKilwa() {
        this.scene.background = new THREE.Color(0x132038);
        this.scene.fog = new THREE.FogExp2(0x132038, 0.0009);

        this.dirLight.color.setHex(0xaaccff);
        this.dirLight.intensity = 2.4;
        this.dirLight.position.set(-200, 300, -200);

        this.hemiLight.color.setHex(0x3a4f78);
        this.hemiLight.groundColor.setHex(0x1d1a18);
        this.hemiLight.intensity = 1.3;

        this.floorMat.roughness = 0.82;
        this._setFloorTexture(this.generateStoneTexture());

        const torchPositions = [
            [-290, 55, -260],
            [290, 55, 260],
            [-210, 55, 260],
            [290, 55, -210],
        ];
        torchPositions.forEach((pos, i) => {
            const light = new THREE.PointLight(i % 2 === 0 ? 0xffaa22 : 0xff7e1a, 45000, 620);
            light.position.set(pos[0], pos[1], pos[2]);
            this.scene.add(light);
            this.pointLights.push(light);
        });
    }

    addSerengetiGrass() {
        const grassGeo = new THREE.ConeGeometry(4, 20, 3);
        const grassMat = new THREE.MeshStandardMaterial({ color: 0x6ab04c, roughness: 1.0 });
        const dummy = new THREE.Object3D();
        const count = this.isMobile ? 140 : 260;
        const instancedMesh = new THREE.InstancedMesh(grassGeo, grassMat, count);
        instancedMesh.receiveShadow = true;

        for (let i = 0; i < count; i++) {
            let x;
            let z;
            do {
                x = (Math.random() - 0.5) * 1800;
                z = (Math.random() - 0.5) * 1800;
            } while (Math.abs(x) < 260 && Math.abs(z) < 210);

            dummy.position.set(x, -40, z);
            dummy.rotation.set((Math.random() - 0.5) * 0.2, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.2);
            const scale = 0.5 + Math.random() * 1.4;
            dummy.scale.set(scale, scale, scale);
            dummy.updateMatrix();
            instancedMesh.setMatrixAt(i, dummy.matrix);
        }
        this.decorations.add(instancedMesh);
    }

    addZanzibarShells() {
        const pebbleGeo = new THREE.DodecahedronGeometry(7, 0);
        const pebbleMat = new THREE.MeshStandardMaterial({ color: 0xeee0cb, roughness: 0.65 });
        const dummy = new THREE.Object3D();
        const count = this.isMobile ? 45 : 80;
        const instanced = new THREE.InstancedMesh(pebbleGeo, pebbleMat, count);
        instanced.receiveShadow = true;

        for (let i = 0; i < count; i++) {
            let x;
            let z;
            do {
                x = (Math.random() - 0.5) * 1400;
                z = (Math.random() - 0.5) * 1400;
            } while (Math.abs(x) < 260 && Math.abs(z) < 210);

            dummy.position.set(x, -47, z);
            dummy.rotation.set(Math.random() * 2, Math.random() * 3, Math.random() * 2);
            const s = 0.5 + Math.random() * 1.1;
            dummy.scale.set(s * 1.3, s * 0.55, s);
            dummy.updateMatrix();
            instanced.setMatrixAt(i, dummy.matrix);
        }
        this.decorations.add(instanced);
    }

    dispose() {
        this._disposeDecorations();
        this.pointLights.forEach((l) => this.scene.remove(l));
        if (this.currentFloorTexture) this.currentFloorTexture.dispose();
        if (this.currentEnvRenderTarget) this.currentEnvRenderTarget.dispose();
        this.pmremGenerator.dispose();
        this.floorMesh.geometry.dispose();
        this.floorMat.dispose();
    }
}
