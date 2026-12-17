import tsParser from '@typescript-eslint/parser';
export default [{
 files:['src/**/*.ts','frontend/**/*.ts','frontend/**/*.tsx','scripts/**/*.ts','test/**/*.ts','e2e/**/*.ts'],
 languageOptions:{parser:tsParser,ecmaVersion:'latest',sourceType:'module'},
 rules:{'no-debugger':'error','no-unreachable':'error','no-unsafe-finally':'error','no-dupe-args':'error','no-async-promise-executor':'error','no-duplicate-case':'error'},
}];
