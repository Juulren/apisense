import Svg, { Path } from "react-native-svg";

/**
 * A box hive in one flat colour, drawn on 24 x 24 like the app's other icons: an
 * overhanging lid, two boxes, the landing board and two legs. The hand grips and
 * the entrance are holes. The same vector is docs/diseno/colmenas/colmena.svg.
 */
export function HiveIcon({ size = 48, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
      <Path d="M4.2 2.2h15.6c.5 0 .9.3 1.1.7l1.5 3c.3.7-.2 1.5-1 1.5H2.6c-.8 0-1.3-.8-1-1.5l1.5-3c.2-.4.6-.7 1.1-.7Z" />
      <Path fillRule="evenodd" d="M4.5 8.4h15v5.1h-15Zm5 1.8a.8.8 0 0 0 0 1.6h5a.8.8 0 0 0 0-1.6Z" />
      <Path fillRule="evenodd" d="M4.5 14.5h15v5.3h-15Zm3.3 2.9c-.4 0-.8.4-.8.8v.8h10v-.8c0-.4-.4-.8-.8-.8Z" />
      <Path d="M3 19.8h18c.4 0 .7.3.7.7s-.3.8-.7.8H3c-.4 0-.7-.4-.7-.8s.3-.7.7-.7Z" />
      <Path d="M5.6 21.3h2.2v1.9c0 .3-.2.5-.5.5H6.1c-.3 0-.5-.2-.5-.5Zm10.6 0h2.2v1.9c0 .3-.2.5-.5.5h-1.2c-.3 0-.5-.2-.5-.5Z" />
    </Svg>
  );
}
