# 发布前隐私检查

- **家庭邀请码**：公开材料只用演示数据，截图中遮住邀请码和账单明细。真实邀请码曾公开时，先作废或更换旧码，再考虑清理 Git 历史和联系 GitHub Support。删除文件或重写分支不保证旧文件立即不可访问。
- **Git 提交身份**：公开仓库建议使用 [GitHub 的 noreply 提交邮箱](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address)，`user.name` 只填显示名。修改配置不会改变已经发布的提交。
- **CloudBase 个人账本**：在目标环境检查 `expenses`、`monthdata` 两个集合，确保读写都仅允许记录创建者。小程序直接访问集合，不在客户端补用户筛选；数据隔离要由服务端规则执行。在测试环境用两个账号验证：各自能维护自己的账单，另一账号既不能读取，也不能修改或删除这些记录。仓库代码不部署或证明云端规则已生效。
- **本地文件**：把真实账单、备份及其他导出放在仓库外或 `exports/`；不要把 `.env`、真实截图或账单样例提交。`.gitignore` 不会移除已经跟踪的文件。
- **日志**：不要记录完整请求 URL、查询参数、响应正文或原始错误对象。排障时使用错误码和 HTTP 状态码；回归测试：`node --test tests/api-privacy.test.js`。
