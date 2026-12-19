# docs/figma-in —— Figma 导出投放区

把 Figma 里导出的 **SVG** 丢进这个目录（一个 Frame 一个文件，文件名 = 目标资产名，如 `room-combat.svg`），
然后：

```bash
npm run figma:check     # 预检：报告每张图会被改成什么、有没有踩禁项
npm run figma:import    # 确认后归一化并写入 assets/sprites/icons/
npm test -- tests/svgDetail.test.ts tests/figmaImport.test.ts
```

规则见 [../Figma制作规范-01.md](../Figma制作规范-01.md)。这个目录里的文件是**输入**，
归一化之后的产物才进 `assets/`；本目录不参与构建，不会被 vite 打包。
