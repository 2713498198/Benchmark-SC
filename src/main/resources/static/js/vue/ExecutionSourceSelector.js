import {computed} from '/vendor/vue/vue.esm-browser.prod.js';
import {SvgIcon} from './shared.js';

export default {
  components:{SvgIcon},
  props:{
    modelValue:{type:String,required:true},
    runners:{type:Array,default:()=>[]},
    dockerRuntime:{type:Object,default:()=>({})},
  },
  emits:['update:modelValue','change'],
  setup(props,{emit}){
    const onlineRunners=computed(()=>props.runners.filter(runner=>runner.online));
    const options=computed(()=>[
      {
        value:'local',
        icon:'terminal',
        title:'Agent HTTP 服务',
        description:'网站直接连接本机或可访问的 Agent HTTP 服务。',
        note:'适合 Agent 开发和接口调试',
        available:true,
      },
      {
        value:'runner',
        icon:'server',
        title:'本地 Runner',
        description:'Runner 轮询网站任务，在本机调用 Agent 并回传结果。',
        note:onlineRunners.value.length?`${onlineRunners.value.length} 个 Runner 在线`:'尚未配对在线 Runner',
        available:onlineRunners.value.length>0,
        actionHref:'#/runner',
        actionLabel:'管理本地 Runner',
      },
      {
        value:'docker',
        icon:'cube',
        title:'Docker 沙箱',
        description:'网站为本次测评创建受限的临时 Agent 容器。',
        note:props.dockerRuntime?.dockerAvailable?'Docker Engine 已连接':'Docker Engine 不可用',
        available:Boolean(props.dockerRuntime?.dockerAvailable),
        actionHref:'#/readme?file=downloads%2Fevaluate%2FQUICKSTART.md',
        actionLabel:'查看 Docker 要求',
      },
    ]);
    function choose(value,available){
      if(!available||value===props.modelValue)return;
      emit('update:modelValue',value);
      emit('change',value);
    }
    return {options,choose};
  },
  template:`
<fieldset class="execution-source-picker">
 <legend>执行来源</legend>
 <div class="execution-source-grid">
  <div v-for="option in options" :key="option.value" class="execution-source-item">
   <label class="execution-source-option" :class="{active:modelValue===option.value,disabled:!option.available}">
    <input type="radio" name="execution-source" :value="option.value" :checked="modelValue===option.value" :disabled="!option.available" :data-execution-source="option.value" @change="choose(option.value,option.available)">
    <span class="execution-source-icon"><SvgIcon :name="option.icon" :size="21"/></span>
    <span class="execution-source-copy"><strong>{{option.title}}</strong><small>{{option.description}}</small><em>{{option.note}}</em></span>
    <span v-if="modelValue===option.value" class="execution-source-check"><SvgIcon name="check" :size="15"/></span>
   </label>
   <a v-if="!option.available&&option.actionHref" class="execution-source-fix" :href="option.actionHref" :data-execution-source-fix="option.value">{{option.actionLabel}} <SvgIcon name="arrow" :size="14"/></a>
  </div>
 </div>
</fieldset>`,
};
