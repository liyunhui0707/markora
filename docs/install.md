# 在 Mac 上开始使用 Markora

[下载 Mac 版（Apple 芯片）](https://github.com/liyunhui0707/markora/releases/download/v0.91.1/Markora-0.91.1-arm64-mac.zip)

适用于 Apple M 系列芯片。在「 → 关于本机」查看芯片型号。安装包声明 macOS 12 或更新；旧系统版本尚未逐一实测。

1. 下载 ZIP，双击解压。GitHub 附件中的 `Markora-0.91.1-arm64-mac.zip` 是应用程序包。
2. 将 `Markora.app` 拖入「应用程序」。以后从这里或 Dock 打开。
3. 双击 Markora，点「新建 Markdown」，选一个普通本地文件夹，取名后开始写作。也可以「打开文件」继续编辑现有的 Markdown。

## 第一次双击遇到系统提示

此发行包使用 ad-hoc 完整性签名，尚未经过 Apple 公证。若 macOS 提示无法验证开发者，先确认下载来自本项目正式发布页。信任来源后，可在刚尝试打开后进入「系统设置 → 隐私与安全性」，为 Markora 选择「仍要打开」并确认。受管理的 Mac 可能需要联系管理员。

[查看 Apple 官方操作截图（含「仍要打开」按钮）](https://support.apple.com/zh-cn/102445)。若提示文件损坏或将损坏电脑，请停止并从发布页重新核实。

## 保存的文件在哪里？

普通可写文件在停笔约一秒后自动保存，连续写作时约每五秒保存。也可按 ⌘S 立即保存。看到「正文已保存」后，点击顶部文档名，选择「在 Finder 中显示」即可找到文件。退出再双击同一个 .md 文件，就能继续写作。

未关联磁盘文件的临时草稿保存在应用内。只读文件可选「另存到本机…」，选择新名称和本地位置继续写作。若取消，原文件仍然保留。「另存为」切换以后编辑的文件；「导出副本」保留当前编辑位置。文件名与已有文件重复时，请选择新名称。

原文件被其他 App 修改时，已绑定且本地没有待保存编辑的自动保存文档会重新读取磁盘内容。双方都有修改时，保留当前文字并提示冲突，可打开详情比较或另存。手动打开的磁盘检查视图为只读。

在 Finder 把文档移到同一磁盘的另一个受支持文件夹后，点「定位文件…」并选择移走的原文件，即可留在当前标签继续写。如果磁盘内容也有变化，可以先核对两份内容。选错同名文件或取消选择会保留当前文字。跨盘移动、复制或其他编辑器通过替换文件保存时，文件身份可能改变；可用「打开 Markdown」打开新位置，或将当前修改另存。

在 Finder 删除文件后，若正文已经保存，点标签上的 × 即可关闭。有未保存修改时，可以另存为新文件、保留草稿或放弃修改并关闭。

可写范围包括通过检查的本地 APFS 目录，以及符合条件的本机 OneDrive 文件。云同步桌面、网络盘和其他不支持的位置可能只能读取。可先选择用户目录中未同步的普通文件夹。

## 更新与回退

从 0.89.0 起，在菜单「帮助 → 检查更新…」查看当前版本和 GitHub 最新正式版。点击「打开发布页」可下载新版。较早版本可直接访问 [最新发行页](https://github.com/liyunhui0707/markora/releases/latest)。

确认文档已保存，正常退出 Markora。需要回退时，先将旧 App 在 Finder 中压缩并保留 ZIP，再将新版拖入原安装位置。回退时先保存文档、退出新版，再还原旧 App。草稿和最近文档使用同一应用身份，更新无需重新配置。默认用哪个 App 打开 .md，可在 Finder 的「显示简介 → 打开方式」里选择。

## 键盘操作

- `F6` / `Shift+F6`：在标题栏、工具栏、正文、大纲之间切换。
- `Option+F10`：进入文字格式工具栏。方向键切换按钮，`Home` / `End` 到首尾，
  `Tab` 离开这一组；按钮使用空格或回车执行。原生格式选择框保持原生操作。
- 原生功能键可能需要同时按 `Fn`，取决于 Mac 的键盘设置。
- 对话框内 `Tab` / `Shift+Tab` 移动，`Escape` 退出或进入已有的未应用修改确认；
  返回触发按钮。中文候选仍在输入时，区域快捷键不会强制提交或转移焦点。

正文与源码的大焦点框仅用于键盘定位；鼠标点击或开始输入后收起，按钮等控件的焦点提示保留。
编辑区和控件名称、焦点提示及两种主题的部分颜色组合已经过定向自动化验证。
这不等同于完整 WCAG 合规、VoiceOver 人工验收或原生 IME 验收。

<details>
<summary>开发者与维护者：源码构建、签名、校验和发版记录</summary>

## 从源码运行和打包（开发者）

仓库锁定 Node **24.20.0**。下列命令在 `apps/desktop/` 内执行：

```sh
mise exec -- npm ci           # 仅新检出；会替换 node_modules
mise exec -- npm run dev      # 当前 Document App
mise exec -- npm run pack     # 本地 .app
mise exec -- npm run dist:mac # 本地 .app 和 ZIP
```

产物位于 `apps/desktop/dist/`；本批隔离验证可指定独立输出目录。
打包会编译生产版 native helper，不能使用带测试钩子的二进制。修改渲染器入口后必须
重建对应 bundle 并验证它与源码一致。历史 `dev:legacy` 为 Vault 开发入口，不是产品启动方式。

分发或安装前核对：包内版本与 `package.json` / lock 一致、真实运行时版本、
项目运行文件和 helper 哈希、`.md` 文件关联、无 `.local`/测试/凭据或旧 Toast UI 文件。
对实际交付 ZIP 计算并独立保存校验值：

```sh
shasum -a 256 /实际路径/Markdown-版本-arm64-mac.zip
```

本机校验值仅证明拿到的是已验证产物，不替代发布者签名。开发检查点、CI 通过与
本地 ZIP 都不代表公开发布批准。签名、公证、真实输入、VoiceOver 和长期使用验收
仍按路线图收口。


## Developer ID 分发准备（维护者）

用户已决定暂不购买 Apple Developer 会员；以下流程保留待产品进度合适时启用，
历史真实输入和基础旁白通过记录只适用于原版本与范围；当前优先继续持续写作和剩余人工验收。

此流程尚未完成实际签名和公证。需要本机钥匙串中可用的 **Developer ID Application**
证书及其私钥；Apple Development 或 ad-hoc 签名不能替代本站外分发流程。
使用已有 Apple Developer 账号在本机配置证书，并以 `notarytool store-credentials`
交互式保存公证凭据。只记录钥匙串 profile 名称；不要把密码、API Key 或私钥放进仓库、
命令历史、日志或聊天。目前产品继续使用既有 bundle ID，不借发布准备迁移用户记录。

完成真实输入、VoiceOver 和持续写作验收后，从通过 CI 的确切提交构建。在
`apps/desktop/` 内设置公开的证书名称（不是密钥）后执行：

```sh
export DOCUMENT_SIGNING_IDENTITY='Developer ID Application: 你的证书名称 (TEAMID)'
mise exec -- npm run pack:document:signed
```

此命令单独输出到 `dist/signed/`，要求分发签名和 Hardened Runtime，并将
`Contents/Resources/document-save` 纳入签名；不上传、不公证、不发布。
缺少有效分发身份时失败，不退回开发签名。原有本地 `pack` / `dist:mac` 行为不变。
维护者应先复核实际包内代码、版本、生产 helper、关联和排除项，再继续。

以下路径与 profile 均为示例，替换为本次明确目标。上传公证只包含待交付 App，
不包含用户文档或私有记录。为每次候选使用新的产物路径，不覆盖旧包：

```sh
ditto -c -k --sequesterRsrc --keepParent dist/signed/Markora-darwin-arm64/Markora.app /本次候选目录/submission.zip
xcrun notarytool submit /本次候选目录/submission.zip --keychain-profile 已配置的profile名称 --wait
# 仅在上一步明确 Accepted 后执行：
xcrun stapler staple dist/signed/Markora-darwin-arm64/Markora.app
mise exec -- npm run verify:document:release -- "$PWD/dist/signed/Markora-darwin-arm64/Markora.app" 实际十位TEAMID
# Staple 改变了 App，重新制作最终交付 ZIP；不能发布之前的 submission.zip：
ditto -c -k --sequesterRsrc --keepParent dist/signed/Markora-darwin-arm64/Markora.app /本次候选目录/markora-版本-arm64-mac.zip
shasum -a 256 /本次候选目录/markora-版本-arm64-mac.zip
```

`verify:document:release` 只读检查包内版本/身份、App 和保存 helper 的 Developer ID、
Team ID、Hardened Runtime、时间戳、票据和 Gatekeeper；任一步失败都返回非零。
它不能替代包内容复核、功能验收或来源真实性判断。

保留公证 submission ID、提交 SHA、签名身份、最终 ZIP 哈希与实际安装结果。
在另一台受支持的 Mac 上通过真实下载路径验收最终 ZIP：首次启动、Finder 打开、
中文输入、保存与恢复、退出后更新和回退。未通过前不发布正式下载或覆盖已有 Release 资产。
签名/公证不等同于功能验收；当前这些发布门槛仍未关闭。

流程依据：[Electron 签名文档](https://www.electronjs.org/docs/latest/tutorial/code-signing)、
[Apple 公证说明](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。
打包使用锁定的 Electron Packager 与 ASAR；静态产品策略保留历史配置文件名，
签名选择经适配器验证，缺证书或签名失败时不会退回 ad-hoc 成功。

</details>
