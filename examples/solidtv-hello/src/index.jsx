// Solid TV hello world: a row of tiles you move through with the remote's
// arrow keys. Plain Solid TV -- nothing here is specific to ScreenKit.
import { createSignal, For } from 'solid-js'
import { createRenderer, Config, loadFonts, View, Text } from '@solidtv/solid'
import { Row, useFocusManager } from '@solidtv/solid/primitives'

Config.fontSettings = { fontFamily: 'Lato', color: 0xffffffff, fontSize: 48 }
Config.animationSettings = { duration: 200, easing: 'ease-out' }
// The app is laid out at 1080p and scaled to the screen: 0.6667 on a 720p TV,
// 2 on 4K, as Solid TV's own starter does per device.
Config.rendererOptions = {
  appWidth: 1920,
  appHeight: 1080,
  deviceLogicalPixelRatio: window.innerHeight / 1080,
  devicePhysicalPixelRatio: 1,
}

const { render } = createRenderer()

// An MSDF atlas: Lightning draws text on the GPU from it (Lato, SIL OFL).
loadFonts([
  {
    type: 'msdf',
    fontFamily: 'Lato',
    atlasDataUrl: '/fonts/Lato-Regular.msdf.json',
    atlasUrl: '/fonts/Lato-Regular.msdf.png',
  },
])

const tiles = [
  { title: 'Movies', color: 0xe5484dff },
  { title: 'Series', color: 0xf76b15ff },
  { title: 'Live', color: 0x30a46cff },
  { title: 'Sports', color: 0x0090ffff },
  { title: 'Kids', color: 0x8e4ec6ff },
]

const Tile = (props) => (
  <View
    width={300}
    height={300}
    color={props.color}
    alpha={0.6}
    scale={1}
    $focus={{ alpha: 1, scale: 1.15 }}
    onFocus={() => props.onFocus(props.title)}
  >
    <Text y={240} width={300} fontSize={40} textAlign="center" contain="width">
      {props.title}
    </Text>
  </View>
)

render(() => {
  useFocusManager()
  const [focused, setFocused] = createSignal(tiles[0].title)
  return (
    <View width={1920} height={1080} color={0x111418ff}>
      <Text x={120} y={120} fontSize={96}>Hello, Solid TV!</Text>
      <Text x={120} y={250} fontSize={40} color={0xb0b4baff}>
        Running natively on ScreenKit. Use the arrow keys.
      </Text>
      <Row x={120} y={420} width={1680} height={300} gap={45} autofocus>
        <For each={tiles}>{(tile) => <Tile {...tile} onFocus={setFocused} />}</For>
      </Row>
      <Text x={120} y={860} fontSize={56}>Focused: {focused()}</Text>
    </View>
  )
})
