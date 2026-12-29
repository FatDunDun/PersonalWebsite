# D 场景素材署名

## 站名字体

`station-title.ttf` 来自 Google Fonts 的 [Ma Shan Zheng](https://fonts.google.com/specimen/Ma+Shan+Zheng)，只包含默认站名“晚风停靠站”所需的字形。Copyright 2018 The Ma Shan Zheng Project Authors。按 [SIL Open Font License 1.1](./station-title-OFL.txt) 分发。[字体项目](https://github.com/googlefonts/mashanzheng)

## Littlest Tokyo

`station.glb` 是 Glen Fox（glenatron）创作的 Littlest Tokyo，依据 Creative Commons Attribution 4.0 International（CC BY 4.0）使用。文件来自 Three.js 官方动画示例，原始 GLB 内保留作者、来源与授权元数据。本项目在运行时调整缩放、位置、材质参数、光照及周边布局，并筛除列车移动轨道，使列车保持静止。

- [原作与作者](https://sketchfab.com/models/94b24a60dc1b48248de50bf087c0f042)
- [作者作品页](https://artstation.com/artwork/1AGwX)
- [CC BY 4.0 授权](https://creativecommons.org/licenses/by/4.0/)
- [参考示例](https://threejs.org/examples/webgl_animation_keyframes.html)
- [模型分发来源](https://github.com/mrdoob/three.js/blob/dev/examples/models/gltf/LittlestTokyo.glb)

## 飞天猪

造型参考《哪吒之魔童降世》中太乙真人的坐骑飞天猪。本站使用 Three.js 重新制作模型、材质和拍耳动画。[可可豆动画影片资料](http://cocoaniworks.net/?page_id=11) · [原片角色概念设计师申威访谈](https://www.zcool.com.cn/article/ZMTAyMTc0OA==.html)

## Fox 回归测试素材

`fox.glb` 来自 Khronos glTF Sample Assets。狐狸基础模型由 PixelMannen 创作，依据 CC0 使用。tomkranis 制作绑定与动画，AsoboStudio 和 scurest 完成 glTF 转换，这些贡献依据 CC BY 4.0 使用。GLB 内保留原始版权声明。本项目在运行时调整缩放、朝向、地面接触以及 Survey、Walk、Run 动画的播放速度和混合，重新处理毛色和法线，并添加随骨骼运动的眼睛、鼻尖与围巾。

- [PixelMannen 模型原作](https://opengameart.org/content/fox-and-shiba)
- [tomkranis 动画作品](https://sketchfab.com/3d-models/low-poly-fox-by-pixelmannen-animated-371dea88d7e04a76af5763f2a36866bc)
- [Khronos 完整来源与授权说明](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/main/Models/Fox/README.md)
- [CC0 1.0 授权](https://creativecommons.org/publicdomain/zero/1.0/)
- [CC BY 4.0 授权](https://creativecommons.org/licenses/by/4.0/)

## 渲染与解码依赖

Three.js 及其 GLTFLoader、DRACOLoader、Reflector、RoomEnvironment 等附加模块依据 MIT 许可使用。Draco 解码器由 Google 发布，依据 Apache License 2.0 使用。项目从安装的 Three.js 包导入 Draco JavaScript 包装及 WASM 文件，并由 Vite 本地打包。[Three.js MIT 许可](https://github.com/mrdoob/three.js/blob/dev/LICENSE) · [Draco Apache 2.0 许可](https://github.com/google/draco/blob/main/LICENSE)
