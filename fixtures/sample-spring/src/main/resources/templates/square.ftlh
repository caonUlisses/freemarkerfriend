[#ftl]
[#-- Square-bracket tag syntax; interpolation remains ${...} (legacy). --]
[#import "fragments/ui.ftl" as ui]
<ul>
  [#list topics as topic]
    <li>[@ui.badge text=topic kind="square"/] ${topic?upper_case}</li>
  [/#list]
</ul>
