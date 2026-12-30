# Mobile app

An [Expo](https://expo.dev) app on Supatype: email sign-up and sign-in, and a private task list.

```sh
npm install
cp .env.example .env.local   # fill in your project's URL and anon key
npm run dev                  # press w for the web, or scan the code with Expo Go
```

`npm run build` writes the web version to `dist/`.

## Store builds

Native builds run on your own [EAS](https://docs.expo.dev/build/introduction/) account. Change the
`ios.bundleIdentifier` and `android.package` in `app.json` to your own, then:

```sh
npx eas-cli@latest init
npx eas-cli@latest env:create --environment production --name EXPO_PUBLIC_SUPATYPE_URL --value <url> --visibility plaintext
npx eas-cli@latest env:create --environment production --name EXPO_PUBLIC_SUPATYPE_ANON_KEY --value <anon key> --visibility plaintext
npx eas-cli@latest build --platform all
```

## Look

Colours, fonts, corner radius and spacing are in `src/theme.ts`, in light and dark. Change them there
and nowhere else.
