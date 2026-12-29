import meadowUrl from "./assets/meadow-pigment.webp?url";
import * as THREE from "three";

/** Subtle world-space pigment variation survives batching and instancing. */
export function createPaintedMaterialFactory({ mobile }: { mobile: boolean }) {
  const meadowPigment=new THREE.TextureLoader().load(meadowUrl);
  meadowPigment.colorSpace=THREE.SRGBColorSpace;
  meadowPigment.wrapS=meadowPigment.wrapT=THREE.RepeatWrapping;
  meadowPigment.anisotropy=4;
  const owned = new Set<THREE.MeshStandardMaterial>();
  const material = (color: THREE.ColorRepresentation, extra: THREE.MeshStandardMaterialParameters = {}, surface: "paint" | "meadow" | "wood" = "paint") => {
    const value = new THREE.MeshStandardMaterial({ color, roughness: .94, metalness: 0, ...extra });
    value.userData.surface = surface;
    value.onBeforeCompile = (shader) => {
      if(surface==="meadow") shader.uniforms.meadowPigment={value:meadowPigment};
      shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
        varying vec3 vPigmentPosition;
        varying vec3 vPigmentNormal;
        ${surface === "wood" ? "attribute vec2 woodGrain; varying vec2 vWoodGrain;" : ""}`);
      shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", `
        vec4 pigmentPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          pigmentPosition = instanceMatrix * pigmentPosition;
        #endif
        vPigmentPosition = (modelMatrix * pigmentPosition).xyz;
        vPigmentNormal = inverseTransformDirection(transformedNormal, viewMatrix);
        ${surface === "wood" ? "vWoodGrain = woodGrain;" : ""}
        #include <project_vertex>`);
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
        varying vec3 vPigmentPosition;
        varying vec3 vPigmentNormal;
        ${surface === "wood" ? "varying vec2 vWoodGrain;" : ""}
${surface==="meadow"?"uniform sampler2D meadowPigment;":""}
        float pigmentHash(vec2 p) {
          vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
          q += dot(q,q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }
        float pigmentNoise(vec2 p) {
          vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(pigmentHash(i),pigmentHash(i+vec2(1,0)),f.x),
            mix(pigmentHash(i+vec2(0,1)),pigmentHash(i+vec2(1,1)),f.x),f.y);
        }`);
      const colorLayer = surface === "meadow" ? `
        // Broad washes follow the hillside. Short, broken cool/warm strokes
        // are restricted to grass and soften into the wash at grazing angles.
        vec2 p = vPigmentPosition.xz;
        float hummock = pigmentNoise(p*.47 + .47*pigmentNoise(p*.13));
        vec2 grain = vec2(p.x*.89 + p.y*.46, p.y*.89 - p.x*.46);
        vec2 strokes = grain*vec2(3.8,12.) + hummock*1.9;
        float detail = 1.0 - smoothstep(.24,.86,max(fwidth(strokes.x),fwidth(strokes.y)));
        float stroke = smoothstep(.43,.68,pigmentNoise(strokes)) * detail;
        float grass = smoothstep(.003,.075,diffuseColor.g - diffuseColor.r);
        vec3 shadowTint = vec3(.76,.91,.94), tipTint = vec3(1.18,1.06,.84);
        diffuseColor.rgb *= mix(vec3(.99),mix(shadowTint,tipTint,smoothstep(.21,.82,hummock)),grass);
        vec3 brushLayer=texture2D(meadowPigment,p*.22+vec2(hummock*.071)).rgb;
        vec3 underpaint=diffuseColor.rgb*(.7+stroke*.12);
        diffuseColor.rgb=mix(diffuseColor.rgb,underpaint+brushLayer*vec3(.8,.75,1.25),grass*.78);
      ` : surface === "wood" ? `
        vec2 grain = vWoodGrain;
        float growth = pigmentNoise(grain*vec2(.64,5.8));
        float fibers = pigmentNoise(grain*vec2(1.9,84.) + growth*3.);
        float detail = 1. - smoothstep(.15,.95,84.*fwidth(grain.y));
        float streak = (growth - .5) * .18 + (fibers - .5) * detail * .17;
        diffuseColor.rgb *= vec3(1.+streak*1.21,1.+streak,1.+streak*.72);
      ` : `
        vec3 pigmentWeights=abs(normalize(vPigmentNormal));
        pigmentWeights/=max(.001,pigmentWeights.x+pigmentWeights.y+pigmentWeights.z);
        float wash=pigmentNoise(vPigmentPosition.xz*.8)*pigmentWeights.y
          +pigmentNoise(vPigmentPosition.xy*.8)*pigmentWeights.z
          +pigmentNoise(vPigmentPosition.zy*.8)*pigmentWeights.x;
        vec2 pigmentDetail=vec2(vPigmentPosition.x+vPigmentPosition.z*.31,
          vPigmentPosition.y+vPigmentPosition.z*.27);
        float brush=pigmentNoise(pigmentDetail*5.0+vec2(wash*.6));
        ${mobile ? "float paper=.5;" : "float paper=mix(pigmentNoise(pigmentDetail*36.0),.5,smoothstep(.25,1.,length(fwidth(pigmentDetail)*36.)));"}
        float pigment=.89+wash*.12+brush*.075+paper*.025;
        diffuseColor.rgb*=pigment;
        diffuseColor.rgb*=mix(vec3(.96,1.008,1.025),vec3(1.035,1.01,.975),wash);
      `;
      shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>\n${colorLayer}`);
    };
    value.customProgramCacheKey = () => `windborne-pigment-${surface}-${mobile ? "light" : "full"}`;
    owned.add(value);
    return value;
  };
  return { material, dispose() { meadowPigment.dispose(); owned.forEach((item) => item.dispose()); owned.clear(); } };
}
