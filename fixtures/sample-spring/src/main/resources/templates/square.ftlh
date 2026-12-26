[#ftl]
[#-- Sintaxe de tags com colchetes; a interpolação continua ${...} (legacy). --]
[#import "fragments/ui.ftl" as ui]
<ul>
  [#list topics as topic]
    <li>[@ui.badge text=topic kind="square"/] ${topic?upper_case}</li>
  [/#list]
</ul>
