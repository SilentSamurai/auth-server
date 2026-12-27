import {
  Component,
  ContentChildren,
  forwardRef,
  Inject,
  Injector,
  Input,
  OnInit,
  QueryList,
  TemplateRef,
  ViewChild,
  ChangeDetectionStrategy
} from '@angular/core';
import {
    ControlValueAccessor,
    FormControl,
    FormControlDirective,
    FormControlName,
    FormGroupDirective,
    NG_VALUE_ACCESSOR,
    NgControl,
    UntypedFormControl,
    Validators,
} from '@angular/forms';
import {InputErrorComponent} from './input-error.component';
import {randomId} from "../util/utils";

@Component({
    selector: 'app-select-option',
    template: `
        <ng-template #ASO>
                <ng-content></ng-content>
        </ng-template>
    `,
    styles: [''],
    providers: [],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class SelectOptionComponent implements OnInit {
    @Input({required: true}) value: string = '';

    loading = true;

    @ViewChild('ASO', {static: true}) template!: TemplateRef<any>;

    constructor() {
    }

    async ngOnInit() {
        this.loading = true;
        this.loading = false;
    }
}

@Component({
    selector: 'app-select-input',
    template: `
        <div class="form-group row mb-2">
            <label
                        class="col-12 col-md-4 col-form-label form-label fw-semibold text-md-end {{
                                disabled ? 'label-muted' : ''
                        }}"
                for="{{ test_id }}_{{ formControlName }}_INPUT"
            >
                {{ label }}:@if (required) {
                <span class="text-danger">*</span>
            }
        </label>
        <div class="col-12 col-md-8">
            <select
                class="form-select"
                [disabled]="disabled"
                (blur)="onTouched()"
                (change)="onSelectChange($event.target)"
            >
                <option disabled value="" selected></option>
                @for (option of options; track option) {
                    <option
                        class="text-truncate"
                        [value]="option.value"
                                        selected="{{
                                                value === option.value ? 'selected' : ''
                                        }}"
                    >
                        @if (option.template) {
                            <ng-container
                                [ngTemplateOutlet]="option.template"
                            ></ng-container>
                        }
                    </option>
                }
            </select>
        </div>
        @if (control.invalid && (control.dirty || control.touched)) {
            <div
                class="text-danger text-end"
                role="alert"
            >
                @if (control.hasError('required')) {
                    <div>
                        {{ label }} is required.
                    </div>
                }
                @for (eh of inputErrors; track eh) {
                    @if (control.hasError(eh.field)) {
                        <div>
                            <ng-container
                                [ngTemplateOutlet]="eh.template"
                            ></ng-container>
                        </div>
                    }
                }
            </div>
        }
        </div>
    `,
    styles: [``],
    providers: [
        {
            provide: NG_VALUE_ACCESSOR,
            useExisting: forwardRef(() => SelectInputComponent),
            multi: true,
        },
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class SelectInputComponent implements ControlValueAccessor, OnInit {
    @Input() test_id: string = randomId();
    @Input({required: true}) formControlName: string = '';
    @Input({required: true}) label: string = '';

    disabled = false;
    @Input() value = '';

    @ContentChildren(SelectOptionComponent)
    options!: QueryList<SelectOptionComponent>;

    @ContentChildren(InputErrorComponent)
    inputErrors!: QueryList<InputErrorComponent>;

    formControl!: UntypedFormControl;

    constructor(@Inject(Injector) private injector: Injector) {
    }

    get required() {
        return this.control?.hasValidator(Validators.required);
    }

    get control() {
        return this.formControl!;
    }

    async ngOnInit(): Promise<void> {
        // console.log("pool: ", this.disabled)
        this.setFormControl();
    }

    setFormControl() {
        try {
            const formControl = this.injector.get(NgControl);
            switch (formControl.constructor) {
                case FormControlName:
                    this.formControl = this.injector
                        .get(FormGroupDirective)
                        .getControl(formControl as FormControlName);
                    break;
                default:
                    this.formControl = (formControl as FormControlDirective)
                        .form as FormControl;
                    break;
            }
        } catch (err) {
            console.error(err);
            this.formControl = new FormControl();
        }
    }

    // Function to call when the value changes.
    onChange = (value: string) => {
    };

    // Function to call when the input is touched (blurred).
    onTouched = () => {
    };

    // Called by Angular to write the value to the component.
    writeValue(value: string): void {
        this.value = value;
    }

    // Called by Angular to register a function that should be called when the value changes.
    registerOnChange(fn: (value: string) => void): void {
        this.onChange = fn;
    }

    // Called by Angular to register a function that should be called when the control is touched.
    registerOnTouched(fn: () => void): void {
        this.onTouched = fn;
    }

    // Called by Angular to disable the component.
    setDisabledState?(isDisabled: boolean): void {
        this.disabled = isDisabled;
    }

    // Update the value and notify the form control.
    onSelectChange(target: any): void {
        this.value = target.value;
        this.onChange(this.value);
        this.onTouched();
    }

    ngAfterViewInit(): void {
    }
}
