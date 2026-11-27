# Подписване на десктопа: macOS (нотаризация) и Windows (Authenticode) — стъпки за Симо

Днес (E9g А5, D-376; D-637 — сертификат от keychain-а, ако има) инсталаторите не са нотаризирани: `pnpm --dir apps/desktop run dist:mac|win|linux` локално или
`.github/workflows/desktop-build.yml` в GitHub Actions (само artifacts, без release). Подписването чака теб (Q-053).
Този документ казва какво да вземеш и какво да зададеш; кодът не се променя — electron-builder подписва сам, когато
види променливите по-долу.

Фактите за променливите са прочетени от самия electron-builder 26.17.0 (`app-builder-lib/out/mac/MacTargetHelper.js`,
`codeSign/windowsSignToolManager.js`, `options/winOptions.d.ts`), 24.10.2026. Страниците на Apple и Microsoft не са
отваряни нощес: цените и менютата в портала са [НП].

## Какво вижда човек днес (без подпис)
- **macOS**: приложението е подписано само ad-hoc (D-380), не с Developer ID. При първо пускане macOS казва, че не може да
  провери приложението → Done → System Settings → Privacy & Security → Open Anyway (веднъж). Десен бутон → Open вече
  не заобикаля проверката на новите macOS. Без ad-hoc подписа (както беше) свалено приложение на Apple Silicon е
  „повредено“ и се отваря само с `xattr -dr com.apple.quarantine /Applications/Harness.app`. За хора извън екипа и
  това не е достатъчно гладко → нотаризация.
- **Windows**: SmartScreen показва „Windows protected your PC“ → More info → Run anyway.
- **Linux**: AppImage и deb не се подписват по този начин; няма предупреждение (по желание: подпис на AppImage с gpg — не е нужен).

## macOS на твоя Mac: без парола при всеки нов билд (D-637, безплатно)
Ad-hoc подписът е различен при всеки билд и keychain-ът („Harness Safe Storage“) иска паролата отново. Сертификат с Team ID
оставя подписа еднакъв между билдовете. Билдът го намира сам, без настройки и без промяна в репото.
1. Инсталирай Xcode от App Store и го отвори веднъж (приеми лиценза и допълнителните компоненти).
2. Xcode → Settings → Accounts → **+** → Apple ID → влез с твоя Apple ID (безплатният стига).
3. Избери акаунта → **Manage Certificates…** → **+** → **Apple Development** → Done.
4. Провери: `security find-identity -v -p codesigning` показва ред `"Apple Development: … (TEAMID)"`. Ако пише
   „0 valid identities“, липсва посредникът Apple WWDR G3: изтегли https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer
   и го отвори (или `security import AppleWWDRCAG3.cer -k ~/Library/Keychains/login.keychain-db`).
5. Строй както досега (`pnpm --dir apps/desktop run dist:mac` или `pnpm site:mac`). В изхода пише `identityName=Apple Development: …`.
6. При първото пускане на подписания Harnova macOS пита за паролата **още веднъж** → **Always Allow**. След това новите
   билдове със същия сертификат не питат [НП — потвърждава се с първия такъв билд].
Сертификатът Apple Development е за твоя Mac. Друг компютър пак вижда „Open Anyway“ — за това е Developer ID по-долу.
`MANDAT_MAC_IDENTITY=-` връща ad-hoc, а `MANDAT_MAC_IDENTITY=<SHA-1>` избира точен сертификат.

## macOS: Developer ID + нотаризация (точните стъпки за v1, D-754)
Нотаризацията иска три неща, които днешната конфигурация **няма**: сертификат Developer ID Application, hardened runtime
и timestamp. Timestamp-ът вече се включва сам за Developer ID (`macTimestamp`, D-637). Hardened runtime е изключен
(`hardenedRuntime: false` в `apps/desktop/electron-builder.config.mjs`) и трябва да се включи само за Developer ID —
стъпка 6. Фактите за electron-builder 26.17.0 са от `app-builder-lib/out/options/macOptions.d.ts` (`notarize`,
прочетено 27.11.2026): нотаризацията тръгва сама, щом е зададена една от трите групи променливи в стъпка 4.
1. Apple Developer Program на твое име или на фирма (годишен абонамент [НП]). Нужен е Apple ID с двуфакторна защита.
2. В developer.apple.com → Certificates → създай **Developer ID Application** сертификат. Изтегли го, отвори го в
   Keychain Access, после File → Export → `.p12` с парола. (Само за dmg извън App Store; „Apple Distribution“ е за App Store.)
3. Запиши си **Team ID** (Membership details).
4. Нотаризацията иска едно от трите (electron-builder проверява в този ред):
   - Apple ID: `APPLE_ID` (имейлът), `APPLE_APP_SPECIFIC_PASSWORD` (appleid.apple.com → App-Specific Passwords),
     `APPLE_TEAM_ID`;
   - или API ключ от App Store Connect: `APPLE_API_KEY` (път до `.p8`), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`;
   - или профил в keychain от `xcrun notarytool store-credentials`: `APPLE_KEYCHAIN_PROFILE` (+ по избор `APPLE_KEYCHAIN`).
5. Сертификатът за подпис: `CSC_LINK` (път до `.p12` или base64 на съдържанието му) и `CSC_KEY_PASSWORD`. На собствения
   ти Mac може и без тях — electron-builder намира „Developer ID Application“ в keychain-а.
6. Сертификатът се избира сам (D-637), но hardened runtime трябва да се включи. В
   `apps/desktop/electron-builder.config.mjs`, в `mac:`, замени `hardenedRuntime: false` с
   ```js
   hardenedRuntime: macTimestamp(identities, macSignIdentity) === undefined, // само за Developer ID
   entitlements: "build-resources/entitlements.mac.plist",
   entitlementsInherit: "build-resources/entitlements.mac.plist",
   ```
   и създай `apps/desktop/build-resources/entitlements.mac.plist`:
   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
   <plist version="1.0"><dict>
     <key>com.apple.security.cs.allow-jit</key><true/>
     <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
     <key>com.apple.security.cs.disable-library-validation</key><true/>
     <key>com.apple.security.device.audio-input</key><true/>
   </dict></plist>
   ```
   Защо всеки ред: V8 на Electron иска JIT; харнесът тръгва с Node-а на Electron (`ELECTRON_RUN_AS_NODE`, D-376) и
   зарежда node-pty (native, D-375); Nova ползва микрофона (D-580) — под hardened runtime без `audio-input` macOS не пита
   изобщо. [НП — минималният набор се проверява с първия подписан билд; ако тръгне без някой ред, махни го.]
   Тестът `builder-config.test.ts` „no hardened runtime“ трябва да се смени заедно с това.
7. Строй: `pnpm --dir apps/desktop run dist:mac`. В изхода трябва да има „notarization successful“. Проверки:
   - `spctl -a -vv -t install Harnova-<версия>-mac-arm64.dmg` → `accepted, source=Notarized Developer ID`;
   - `xcrun stapler validate Harnova-<версия>-mac-arm64.dmg` → `The validate action worked!`;
   - монтирай dmg-а, `codesign -dv --verbose=4 /Volumes/Harnova*/Harnova.app` → `Authority=Developer ID Application: …`,
     `flags=0x10000(runtime)`;
   - отвори приложението от свален dmg (с quarantine): без „Open Anyway“, микрофонът на Nova пита веднъж.
8. Чак с нотаризиран билд обновлението се инсталира на място (следващия раздел). До тогава приложението само предлага
   страницата за изтегляне (D-750).

## Обновления: какво трябва да има в GitHub Release (D-750)
Инсталираното macOS приложение проверява за обновления при старт: GitHub Releases на SimoSabev/AI-Harness-NOIT
(`apps/desktop/src/updater.ts`, Q-054). В dev — никога. Изключва се от Настройки → Локален достъп → „Проверявай за
обновления автоматично“ или с `MANDAT_UPDATE_FEED=off`. Нищо не се изтегля и не се инсталира без два клика на човека
(„Изтегли“, после „Рестартирай и инсталирай“); `autoDownload` и `autoInstallOnAppQuit` са изключени.
electron-updater на macOS инсталира от **zip** (Squirrel.Mac), не от dmg, и чете `latest-mac.yml` от последния release.
Затова билдът вече строи и zip (`mac.target`: dmg + zip). Към всеки release качи от `release/`:
- `Harnova-<версия>-mac-arm64.dmg` (за хората, `apps/site/releases.json`);
- `Harnova-<версия>-mac-arm64.zip` и `Harnova-<версия>-mac-arm64.zip.blockmap`;
- `latest-mac.yml` (electron-builder го пише до файловете и при `--publish never`; в него са името, размерът и sha512 на zip-а).
Release без `latest-mac.yml` (като v0.1.0) просто не се намира: проверката мълчи. Squirrel.Mac сравнява подписа на новото
приложение с подписа на старото: ad-hoc и Apple Development билдове не минават тази проверка надеждно [НП], затова при
грешка след „Изтегли“ приложението казва, че не може да се обнови на място, и отваря страницата за изтегляне.

## Windows: Authenticode
Има два пътя; новите OV/EV сертификати вече не се дават като свободен `.pfx` файл, а върху хардуерен токен или в облачен
HSM [НП — провери при издателя], затова Azure е по-лесният път за CI.
- **Azure Trusted Signing** (препоръчано): акаунт в Azure, Trusted Signing account + Certificate profile. В
  `win` на конфигурацията добави `azureSignOptions: { publisherName, endpoint, certificateProfileName, codeSigningAccountName }`.
  Вход в Entra ID през променливите на средата на Azure (`AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`).
- **Класически `.pfx`**: `WIN_CSC_LINK` (или `CSC_LINK`) — път/base64 на `.pfx`, `WIN_CSC_KEY_PASSWORD`. electron-builder
  подписва с signtool.
Строй: `pnpm --dir apps/desktop run dist:win` (на Windows). Проверка: десен бутон върху `.exe` → Properties → Digital Signatures.

## В GitHub Actions
1. Repo → Settings → Secrets and variables → Actions → добави секретите (напр. `CSC_LINK` като base64 на `.p12`,
   `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`; за Windows `AZURE_*`).
2. В `.github/workflows/desktop-build.yml` махни `CSC_IDENTITY_AUTO_DISCOVERY: "false"` и подай секретите като `env:`
   само на стъпката `dist:*` на съответната ОС.
3. Workflow-ът и тогава **не публикува**: `--publish never` остава. Release с инсталаторите правиш ръчно (или с отделно
   решение) с файловете от раздела „Обновления“; macOS приложението ги намира само (D-750).

## Защо не сега
Правило 3: без публикуване и без подписи от името на човек, който спи. Неподписаният dmg е достатъчен за проверката на
AC-12.1 на тази машина; подписът е само конфигурация отгоре.
