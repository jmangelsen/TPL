/** Small TPL wordmark: three stacked layers plus the publication name. */
export function TplMark() {
  return (
    <div className="tpl-mark">
      <span className="tpl-mark-bars" aria-hidden="true">
        <i /><i /><i />
      </span>
      <span className="tpl-mark-word">The Physical Layer</span>
    </div>
  );
}
