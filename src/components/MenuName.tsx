import { parseMenuName } from "../lib/cafeMenu";

// 漢字とカタカナの境目に、折り返してよい位置（幅のない空白）を入れる。表示だけで、名前は変えない
const withBreakPoints = (text: string): string =>
  text.replace(/([\u4e00-\u9fff々])(?=[ァ-ヶ])|([ァ-ヶー])(?=[\u4e00-\u9fff])/g, "$&\u200b");

// 販売商品の名前（HOT / ICE は札にして、改行は登録した位置で折り返す）
export default function MenuName({
  name,
  choose = false,
  pick = false,
}: {
  name: string;
  choose?: boolean; // レジで HOT / ICE を選ぶ商品
  pick?: boolean; // レジで種類を選ぶ商品
}) {
  const { base, temp } = parseMenuName(name);
  // 1行が長い名前は、少し小さい文字にして折り返しを減らす
  const long = base.split("\n").some((line) => line.length > 7);
  return (
    <>
      {temp && <span className={`temp-badge ${temp.toLowerCase()}`}>{temp}</span>}
      {choose && !temp && (
        <span className="temp-both" aria-label="HOT か ICE を選ぶ">
          <span className="temp-badge hot">HOT</span>
          <span className="temp-badge ice">ICE</span>
        </span>
      )}
      <span className={`menu-name-text ${long ? "long" : ""}`}>{withBreakPoints(base)}</span>
      {pick && <span className="variant-badge">種類を選ぶ</span>}
    </>
  );
}
