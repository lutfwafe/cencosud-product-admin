import { Component, Input, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { FirebaseService } from 'src/app/services/firebase';
import { User } from 'src/app/models/user.model';
import { Utils } from 'src/app/services/utils';
import { HeaderComponent } from '../header/header.component';
import { CustomInputComponent } from '../custom-input/custom-input.component';
import { Product } from 'src/app/models/product.model';
import { addIcons } from 'ionicons';
import { 
  imageOutline, 
  cameraOutline, 
  pricetagOutline, 
  barChartOutline, 
  checkmarkCircleOutline,
  personOutline
} from 'ionicons/icons';

@Component({
  selector: 'app-add-update-product',
  templateUrl: './add-update-product.component.html',
  styleUrls: ['./add-update-product.component.scss'],
  standalone: true,
  imports: [
    IonicModule,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    HeaderComponent,
    CustomInputComponent
  ]
})
export class AddUpdateProductComponent implements OnInit {

  @Input() product?: Product;

  form = new FormGroup({
    id: new FormControl(''),
    name: new FormControl('', [Validators.required, Validators.minLength(4)]),
    price: new FormControl<number | null>(null, [Validators.required, Validators.min(0)]),
    soldUnits: new FormControl<number | null>(null, [Validators.required, Validators.min(0)]),
    image: new FormControl('', [Validators.required])
  });

  firebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils);
  user!: User;

  constructor() {
    addIcons({ 
      imageOutline, 
      cameraOutline, 
      pricetagOutline, 
      barChartOutline, 
      checkmarkCircleOutline,
      personOutline
    });
  }

  ngOnInit() {
    this.user = this.utilsSvc.getFromLocalStorage('user');
    
    // Si se pasa un producto, estamos en modo edición: cargamos los valores en el formulario
    if (this.product) {
      this.form.setValue({
        id: this.product.id || '',
        name: this.product.name,
        price: this.product.price,
        soldUnits: this.product.soldUnits,
        image: this.product.image
      });
    }
  }

  // ==== Programar selección de imagen mediante un input oculto de tipo archivo ====
  async takeImage() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = async (event: any) => {
      const file = event.target.files[0];
      if (file) {
        const loading = await this.utilsSvc.loading();
        await loading.present();

        const reader = new FileReader();
        reader.onload = () => {
          this.form.controls.image.setValue(reader.result as string);
          loading.dismiss();
        };
        reader.onerror = (error) => {
          console.error(error);
          loading.dismiss();
          this.utilsSvc.presentToast({
            message: 'Error al cargar la imagen.',
            duration: 2000,
            color: 'danger',
            position: 'middle',
            icon: 'alert-circle-outline'
          });
        };
        reader.readAsDataURL(file);
      }
    };
    input.click();
  }

  // ==== Enviar formulario (Guardar o Actualizar) ====
  async submit() {
    if (this.form.valid) {
      if (this.product) {
        this.updateProduct();
      } else {
        this.createProduct();
      }
    }
  }

  // ==== Crear Producto ====
  async createProduct() {
    const loading = await this.utilsSvc.loading();
    await loading.present();

    const path = `users/${this.user.uid}/products`;
    
    // Eliminamos el id vacío para que Firestore lo autogenere
    const productData = { ...this.form.value };
    delete productData.id;

    this.firebaseSvc.addDocument(path, productData).then(async () => {
      this.utilsSvc.dismissModal({ success: true });
      this.utilsSvc.presentToast({
        message: 'Producto creado exitosamente',
        duration: 1500,
        color: 'success',
        position: 'middle',
        icon: 'checkmark-circle-outline'
      });
    }).catch(error => {
      console.error(error);
      this.utilsSvc.presentToast({
        message: error.message,
        duration: 2500,
        color: 'danger',
        position: 'middle',
        icon: 'alert-circle-outline'
      });
    }).finally(() => {
      loading.dismiss();
    });
  }

  // ==== Actualizar Producto ====
  async updateProduct() {
    const loading = await this.utilsSvc.loading();
    await loading.present();

    const path = `users/${this.user.uid}/products/${this.product!.id}`;
    const productData = { ...this.form.value };
    delete productData.id; // No queremos guardar el id dentro del documento

    this.firebaseSvc.updateDocument(path, productData).then(async () => {
      this.utilsSvc.dismissModal({ success: true });
      this.utilsSvc.presentToast({
        message: 'Producto actualizado exitosamente',
        duration: 1500,
        color: 'success',
        position: 'middle',
        icon: 'checkmark-circle-outline'
      });
    }).catch(error => {
      console.error(error);
      this.utilsSvc.presentToast({
        message: error.message,
        duration: 2500,
        color: 'danger',
        position: 'middle',
        icon: 'alert-circle-outline'
      });
    }).finally(() => {
      loading.dismiss();
    });
  }
}