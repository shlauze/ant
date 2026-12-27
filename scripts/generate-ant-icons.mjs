import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(readFileSync(new URL('src/assets/ant/manifest.json', root), 'utf8'))
const pascal = (name) => name.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('')
const icons = manifest.ui.map((name) => {
  const svg = readFileSync(new URL(`src/assets/ant/ui/${name}.svg`, root), 'utf8')
  const body = svg.replace(/^<svg\b[^>]*>/, '').replace(/<\/svg>\s*$/, '')
    .replace(/stroke-width=/g, 'strokeWidth=')
    .replace(/stroke-linecap=/g, 'strokeLinecap=')
    .replace(/stroke-linejoin=/g, 'strokeLinejoin=')
  return `export const Ant${pascal(name)} = /* @__PURE__ */ createIcon('${name}', ${body})`
}).join('\n\n')

const output = `// Generated from the supplied ANT SVGs by scripts/generate-ant-icons.mjs.
// Edit the source SVGs, then regenerate. Geometry and the 1.7 px stroke are preserved.
import { forwardRef, type ReactNode, type SVGProps, type ComponentType } from 'react'

export type AntIconProps = SVGProps<SVGSVGElement> & { size?: number | string }
export type IconComponent = ComponentType<AntIconProps>

function createIcon(name: string, drawing: ReactNode) {
  const Icon = forwardRef<SVGSVGElement, AntIconProps>(function AntIcon(
    { size = 24, className = '', ...props }, ref,
  ) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24"
        fill="none" className={('antIcon ' + className).trim()} {...props} ref={ref}
        data-ant-icon={name} aria-hidden="true" focusable="false">
        {drawing}
      </svg>
    )
  })
  Icon.displayName = 'Ant' + name
  return Icon
}

${icons}
`

const target = fileURLToPath(new URL('src/ant-icons.tsx', root))
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== output) throw new Error('Run node scripts/generate-ant-icons.mjs')
} else {
  writeFileSync(target, output)
}
